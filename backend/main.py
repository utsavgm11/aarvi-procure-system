import random
import logging
import os
import shutil
import io
import re
import time
import secrets
import hashlib
import jwt
import bcrypt
from typing import List, Optional, Union
from datetime import date, datetime, timedelta
from pydantic import BaseModel
from fastapi import FastAPI, Depends, HTTPException, BackgroundTasks, UploadFile, File, Form, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import StreamingResponse, JSONResponse
from sqlalchemy.orm import Session
from sqlalchemy import or_, text
from database import get_db, SessionLocal
import models
from email_service import send_workflow_email
import cloudinary
import cloudinary.uploader
from apscheduler.schedulers.background import BackgroundScheduler
# 🎯 PURE PYTHON ENGINES (Zero System Dependencies for Render.com)
from xhtml2pdf import pisa
from docx import Document
from docx.shared import Inches, Pt, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.enum.table import WD_TABLE_ALIGNMENT

# 1. System Logging Configurations
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("AarviProcure")

# 🛡️ Disable public /docs, /redoc, and /openapi.json in production so attackers cannot map APIs
ENABLE_API_DOCS = os.getenv("ENABLE_API_DOCS", "false").lower() == "true"
app = FastAPI(
    title="Aarvi Encon - Workflow ERP Engine",
    version="3.5.0",
    docs_url="/docs" if ENABLE_API_DOCS else None,
    redoc_url="/redoc" if ENABLE_API_DOCS else None,
    openapi_url="/openapi.json" if ENABLE_API_DOCS else None,
)

# 🎯 Configure Cloudinary securely
cloudinary.config(
    cloud_name=os.getenv("CLOUDINARY_CLOUD_NAME"),
    api_key=os.getenv("CLOUDINARY_API_KEY"),
    api_secret=os.getenv("CLOUDINARY_API_SECRET"),
    secure=True
)

UPLOAD_DIR = "storage/quotation_files"
os.makedirs(UPLOAD_DIR, exist_ok=True)
os.makedirs("storage/po_templates", exist_ok=True)
app.mount("/storage", StaticFiles(directory="storage"), name="storage")

# 🛡️ JWT & BCRYPT CRYPTOGRAPHIC ENGINE + BRUTE-FORCE RATE LIMITER
JWT_ALGORITHM = "HS256"
JWT_SECRET_KEY = os.getenv("JWT_SECRET_KEY") or hashlib.sha256(
    (os.getenv("DATABASE_URL", "") + os.getenv("CLOUDINARY_API_SECRET", "aarvi-prod-fallback-key")).encode("utf-8")
).hexdigest()

LOGIN_ATTEMPTS = {}  # key: "ip|email" -> [timestamp, ...]
MAX_LOGIN_ATTEMPTS = 5
LOCKOUT_WINDOW_SECONDS = 900  # 15 minutes


def hash_password_bcrypt(plain_password: str) -> str:
    return bcrypt.hashpw(plain_password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")


def verify_and_upgrade_password(db: Session, user_obj, plain_password: str) -> bool:
    """Verifies bcrypt hashes AND seamlessly upgrades legacy plain-text passwords on login."""
    stored = getattr(user_obj, "password_hash", "") or ""
    if stored.startswith("$2b$") or stored.startswith("$2a$"):
        try:
            return bcrypt.checkpw(plain_password.encode("utf-8"), stored.encode("utf-8"))
        except Exception:
            return False
    # Legacy plain-text match -> constant-time check + auto-upgrade to bcrypt in Neon
    if secrets.compare_digest(stored, plain_password):
        try:
            user_obj.password_hash = hash_password_bcrypt(plain_password)
            db.commit()
        except Exception:
            db.rollback()
        return True
    return False


def create_access_token(user_obj, remember_me: bool = False) -> str:
    exp_delta = timedelta(days=7) if remember_me else timedelta(hours=12)
    now_utc = datetime.utcnow()
    payload = {
        "sub": str(user_obj.id),
        "email": user_obj.email,
        "role": user_obj.role,
        "name": user_obj.name,
        "iat": now_utc,
        "exp": now_utc + exp_delta,
    }
    return jwt.encode(payload, JWT_SECRET_KEY, algorithm=JWT_ALGORITHM)


# 🛡️ GLOBAL ZERO-TRUST JWT MIDDLEWARE & HTTP SECURITY HEADERS
@app.middleware("http")
async def security_and_jwt_middleware(request: Request, call_next):
    path = request.url.path

    is_public_route = (
        request.method == "OPTIONS"
        or path == "/"
        or path == "/api/auth/login"
        or path.startswith("/storage/")
        or (path.startswith("/api/purchase-orders/") and (path.endswith("/download-pdf") or path.endswith("/download-docx")))
        or (ENABLE_API_DOCS and path in ["/docs", "/redoc", "/openapi.json"])
    )

    if path.startswith("/api/") and not is_public_route:
        auth_header = request.headers.get("Authorization", "")
        token = ""
        if auth_header.startswith("Bearer "):
            token = auth_header.split(" ", 1)[1].strip()
        elif request.query_params.get("token"):
            token = request.query_params.get("token", "").strip()

        if not token:
            return JSONResponse(status_code=401, content={"detail": "Authentication required. Missing Bearer token."})

        try:
            decoded = jwt.decode(token, JWT_SECRET_KEY, algorithms=[JWT_ALGORITHM])
            request.state.user = decoded
        except jwt.ExpiredSignatureError:
            return JSONResponse(status_code=401, content={"detail": "Session expired. Please log in again."})
        except jwt.InvalidTokenError:
            return JSONResponse(status_code=401, content={"detail": "Invalid security token."})

        if path.startswith("/api/admin/") and decoded.get("role") not in ["Admin", "Purchase Executive"]:
            return JSONResponse(status_code=403, content={"detail": "Insufficient privileges for IT Admin operations."})

    response = await call_next(request)

    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "SAMEORIGIN"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    response.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
    return response


# 2. Complete CORS Rules
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "https://aarvi-procure-system.vercel.app", "https://procure.aarviencon.com"],
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "Accept", "Origin"],
)


# 🎯 GLOBAL IST TIME ENGINE
def get_ist_time():
    return datetime.utcnow() + timedelta(hours=5, minutes=30)


# =========================================================================
# 🎯 SAFE SCHEMA AUTO-MIGRATION (Updates #1–#5 + Neon Cloud PO Templates)
# =========================================================================
def ensure_system_schema():
    """Safely creates ARC, Notification, Project Closure & PO Template tables without breaking existing data."""
    db = SessionLocal()
    try:
        ticket_table = getattr(models.MaterialTicket, "__tablename__", "material_tickets")
        exp_table = getattr(models.ExpenseClaim, "__tablename__", "expense_claims")
        quote_table = getattr(models.Quotation, "__tablename__", "quotations")
        po_table = getattr(models.PurchaseOrder, "__tablename__", "purchase_orders")
        user_table = getattr(models.User, "__tablename__", "users")
        ddl_statements = [
            f"ALTER TABLE {ticket_table} ADD COLUMN IF NOT EXISTS origin_source VARCHAR(100) DEFAULT 'Site Coordinator'",
            f"ALTER TABLE {ticket_table} ADD COLUMN IF NOT EXISTS created_by_name VARCHAR(255)",
            f"ALTER TABLE {ticket_table} ADD COLUMN IF NOT EXISTS created_by_role VARCHAR(100)",
            f"ALTER TABLE {exp_table} ADD COLUMN IF NOT EXISTS expense_type VARCHAR(50) DEFAULT 'Employee'",
            f"ALTER TABLE {exp_table} ADD COLUMN IF NOT EXISTS project_name VARCHAR(255)",
            f"ALTER TABLE {exp_table} ADD COLUMN IF NOT EXISTS assigned_pm_id INTEGER",
            f"ALTER TABLE {exp_table} ADD COLUMN IF NOT EXISTS project_manager_name VARCHAR(255)",
            f"ALTER TABLE {exp_table} ADD COLUMN IF NOT EXISTS vendor_name VARCHAR(255)",
            f"ALTER TABLE {exp_table} ADD COLUMN IF NOT EXISTS vendor_invoice_no VARCHAR(255)",
            f"ALTER TABLE {exp_table} ADD COLUMN IF NOT EXISTS remarks TEXT",
            f"ALTER TABLE {exp_table} ADD COLUMN IF NOT EXISTS pm_remarks TEXT",
            f"ALTER TABLE {exp_table} ADD COLUMN IF NOT EXISTS pm_approved_at TIMESTAMP",
            f"ALTER TABLE {exp_table} ADD COLUMN IF NOT EXISTS submitted_by_id INTEGER",
            f"ALTER TABLE {exp_table} ADD COLUMN IF NOT EXISTS submitted_by_name VARCHAR(255)",
            f"ALTER TABLE {quote_table} ADD COLUMN IF NOT EXISTS advance_percentage FLOAT DEFAULT 0.0",
            f"ALTER TABLE {quote_table} ADD COLUMN IF NOT EXISTS balance_due_days INTEGER DEFAULT 0",
            f"ALTER TABLE {quote_table} ADD COLUMN IF NOT EXISTS arc_id INTEGER",
            f"ALTER TABLE {quote_table} ADD COLUMN IF NOT EXISTS arc_number VARCHAR(100)",
            f"ALTER TABLE {po_table} ADD COLUMN IF NOT EXISTS arc_id INTEGER",
            f"ALTER TABLE {po_table} ADD COLUMN IF NOT EXISTS arc_number VARCHAR(100)",
            f"ALTER TABLE {po_table} ADD COLUMN IF NOT EXISTS advance_percentage FLOAT DEFAULT 0.0",
            f"ALTER TABLE {po_table} ADD COLUMN IF NOT EXISTS balance_due_days INTEGER DEFAULT 0",
            f"ALTER TABLE {po_table} ADD COLUMN IF NOT EXISTS balance_due_date VARCHAR(50)",
            f"ALTER TABLE {po_table} ADD COLUMN IF NOT EXISTS balance_pm_status VARCHAR(50) DEFAULT 'NONE'",
            f"ALTER TABLE {po_table} ADD COLUMN IF NOT EXISTS balance_invoice_url TEXT",
            f"ALTER TABLE {po_table} ADD COLUMN IF NOT EXISTS balance_remarks TEXT",
            f"ALTER TABLE {po_table} ADD COLUMN IF NOT EXISTS pi_uploaded_by VARCHAR(255)",
            f"ALTER TABLE {po_table} ADD COLUMN IF NOT EXISTS pi_uploaded_role VARCHAR(100)",
            f"ALTER TABLE {po_table} ADD COLUMN IF NOT EXISTS tax_invoice_uploaded_by VARCHAR(255)",
            f"ALTER TABLE {po_table} ADD COLUMN IF NOT EXISTS tax_invoice_uploaded_role VARCHAR(100)",
            f"ALTER TABLE {user_table} ADD COLUMN IF NOT EXISTS phone VARCHAR(30)",
            f"ALTER TABLE {user_table} ADD COLUMN IF NOT EXISTS branch VARCHAR(120)",
            f"ALTER TABLE {user_table} ADD COLUMN IF NOT EXISTS profile_photo_url TEXT",
            """
            CREATE TABLE IF NOT EXISTS system_notifications (
                id SERIAL PRIMARY KEY,
                user_id INTEGER NOT NULL,
                notif_type VARCHAR(50) DEFAULT 'payment',
                title VARCHAR(255),
                message TEXT NOT NULL,
                reference_no VARCHAR(100),
                link VARCHAR(255),
                is_read BOOLEAN DEFAULT FALSE,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
            """,
            """
            CREATE TABLE IF NOT EXISTS rate_contracts (
                id SERIAL PRIMARY KEY,
                arc_number VARCHAR(100) UNIQUE NOT NULL,
                vendor_name VARCHAR(255) NOT NULL,
                vendor_address TEXT,
                vendor_contact VARCHAR(100),
                vendor_email VARCHAR(255),
                product_description TEXT NOT NULL,
                make_brand VARCHAR(255),
                unit_price NUMERIC(12, 2) NOT NULL,
                gst_percentage NUMERIC(5, 2) DEFAULT 18.0,
                total_quantity INTEGER NOT NULL,
                remaining_quantity INTEGER NOT NULL,
                valid_from VARCHAR(50),
                valid_until VARCHAR(50),
                payment_terms TEXT,
                advance_percentage FLOAT DEFAULT 0.0,
                balance_due_days INTEGER DEFAULT 0,
                contract_file_url TEXT,
                remarks TEXT,
                is_active BOOLEAN DEFAULT TRUE,
                created_by VARCHAR(255),
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
            """,
            """
            CREATE TABLE IF NOT EXISTS rate_contract_drawdowns (
                id SERIAL PRIMARY KEY,
                arc_id INTEGER NOT NULL,
                arc_number VARCHAR(100) NOT NULL,
                ticket_number VARCHAR(100) NOT NULL,
                po_number VARCHAR(100),
                project_code VARCHAR(100),
                project_name VARCHAR(255),
                item_index INTEGER,
                quantity_drawn INTEGER NOT NULL,
                balance_after INTEGER NOT NULL,
                invoice_no VARCHAR(100),
                invoice_date VARCHAR(50),
                invoice_url TEXT,
                remarks TEXT,
                created_by VARCHAR(255),
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
            """,
            """
            CREATE TABLE IF NOT EXISTS project_closures (
                id SERIAL PRIMARY KEY,
                project_code VARCHAR(100) UNIQUE NOT NULL,
                project_name VARCHAR(255),
                status VARCHAR(100) DEFAULT 'Active',
                origin_source VARCHAR(100) DEFAULT 'Site Initiated Closure',
                requested_by_id INTEGER,
                requested_by_name VARCHAR(255),
                requested_by_role VARCHAR(100),
                handover_date VARCHAR(50),
                deposit_recovery_notes TEXT,
                request_remarks TEXT,
                requested_at TIMESTAMP,
                assigned_pm_id INTEGER,
                pm_approved_by VARCHAR(255),
                pm_remarks TEXT,
                pm_approved_at TIMESTAMP,
                finalized_by VARCHAR(255),
                finalized_role VARCHAR(100),
                final_remarks TEXT,
                finalized_at TIMESTAMP,
                terminated_leases_count INTEGER DEFAULT 0,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
            """,
            """
            CREATE TABLE IF NOT EXISTS po_templates (
                ref_id VARCHAR(120) PRIMARY KEY,
                html_content TEXT NOT NULL,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
            """
        ]
        for stmt in ddl_statements:
            try:
                db.execute(text(stmt))
                db.commit()
            except Exception:
                db.rollback()
    except Exception as e:
        logger.warning(f"Schema check skipped or already up to date: {str(e)}")
    finally:
        db.close()

def get_project_closure_map(db: Session) -> dict:
    """Returns a case-normalized dict mapping UPPER(project_code) -> project_closures row dict."""
    try:
        rows = db.execute(text("SELECT * FROM project_closures")).mappings().all()
        return {str(r["project_code"]).strip().upper(): dict(r) for r in rows if r.get("project_code")}
    except Exception:
        db.rollback()
        return {}


def assert_project_is_open(db: Session, project_code: str):
    """Hard-Stop Guard: Blocks any new requisitions, direct POs, or expense claims on a CLOSED project."""
    if not project_code:
        return
    norm_code = project_code.strip().upper()
    try:
        row = db.execute(
            text("SELECT status, finalized_by, finalized_at FROM project_closures WHERE UPPER(TRIM(project_code)) = :pcode"),
            {"pcode": norm_code}
        ).mappings().first()
        if row and row.get("status") == "PROJECT CLOSED":
            raise HTTPException(
                status_code=400,
                detail=f"Project {project_code.strip()} is permanently CLOSED & FINANCIALLY LOCKED. New material requests, leases, and site expense claims are blocked."
            )
    except HTTPException:
        raise
    except Exception:
        db.rollback()


def dispatch_closure_notifications(
    db: Session,
    background_tasks: BackgroundTasks,
    recipient_user_ids: List[int],
    notif_type: str,
    title: str,
    bell_message: str,
    email_subject: str,
    project_code: str,
    project_name: str,
    status_label: str
):
    """Sends persistent bell alerts (/projects) + simple emails for each Project Closure step."""
    clean_ids = list({int(uid) for uid in recipient_user_ids if uid is not None})
    if not clean_ids:
        return
    users = db.query(models.User).filter(
        models.User.id.in_(clean_ids),
        models.User.is_active == True
    ).all()
    seen_emails = set()
    now_ist = get_ist_time()
    for u in users:
        try:
            db.execute(
                text("""
                    INSERT INTO system_notifications (
                        user_id, notif_type, title, message, reference_no, link, is_read, created_at
                    ) VALUES (
                        :uid, :ntype, :title, :msg, :refno, '/projects', FALSE, :cat
                    )
                """),
                {
                    "uid": u.id,
                    "ntype": notif_type,
                    "title": title,
                    "msg": bell_message,
                    "refno": project_code,
                    "cat": now_ist
                }
            )
        except Exception:
            db.rollback()
        if u.email and u.email not in seen_emails:
            seen_emails.add(u.email)
            background_tasks.add_task(
                send_workflow_email,
                recipient_email=u.email,
                recipient_name=u.name,
                subject=email_subject,
                ticket_number=project_code,
                project_name=f"{project_code} — {project_name}",
                status=status_label
            )
    try:
        db.commit()
    except Exception:
        db.rollback()


def get_role_payment_link(role: str) -> str:
    """Routes each stakeholder role to the right screen when they click a payment alert."""
    if role == "Site Coordinator":
        return "/dashboard/raise"
    if role == "Site Manager":
        return "/dashboard/vetting"
    return "/dashboard/po-ledger"


def dispatch_payment_notifications(
    db: Session,
    background_tasks: BackgroundTasks,
    recipient_user_ids: List[int],
    email_subject: str,
    email_body_sentence: str,
    bell_message: str,
    ticket_or_claim_ref: str,
    project_display: str,
    status_display: str,
    payment_details: dict
):
    """
    Deduplicates recipients across Project Manager, Site Manager, Purchase Executive(s),
    and Site Coordinator/Submitter — saving an in-app bell notification AND queuing a
    clear, plain-English email for each active user.
    """
    clean_ids = list({int(uid) for uid in recipient_user_ids if uid is not None})
    if not clean_ids:
        return

    users = db.query(models.User).filter(
        models.User.id.in_(clean_ids),
        models.User.is_active == True
    ).all()

    seen_emails = set()
    now_ist = get_ist_time()

    for u in users:
        target_link = get_role_payment_link(u.role)

        # 1. Save persistent in-app bell notification
        try:
            db.execute(
                text("""
                    INSERT INTO system_notifications (
                        user_id, notif_type, title, message, reference_no, link, is_read, created_at
                    ) VALUES (
                        :uid, 'payment', :title, :msg, :refno, :lnk, FALSE, :cat
                    )
                """),
                {
                    "uid": u.id,
                    "title": email_subject,
                    "msg": bell_message,
                    "refno": ticket_or_claim_ref,
                    "lnk": target_link,
                    "cat": now_ist
                }
            )
        except Exception as e:
            db.rollback()
            logger.warning(f"In-app notification insert skipped for user {u.id}: {str(e)}")

        # 2. Queue plain-English payment completion email (deduplicated by email address)
        if u.email and u.email not in seen_emails:
            seen_emails.add(u.email)
            background_tasks.add_task(
                send_workflow_email,
                recipient_email=u.email,
                recipient_name=u.name,
                subject=email_body_sentence,
                ticket_number=ticket_or_claim_ref,
                project_name=project_display,
                status=status_display,
                payment_details=payment_details
            )

    try:
        db.commit()
    except Exception:
        db.rollback()

# Helper to read Update #3 MaterialTicket origin metadata safely even if models.py wasn't reloaded yet
def get_ticket_origin_meta(db: Session, ticket_obj) -> dict:
    if not ticket_obj:
        return {"origin_source": "Site Coordinator", "created_by_name": "", "created_by_role": ""}

    origin = getattr(ticket_obj, "origin_source", None)
    c_name = getattr(ticket_obj, "created_by_name", None)
    c_role = getattr(ticket_obj, "created_by_role", None)

    if origin is None and not hasattr(models.MaterialTicket, "origin_source"):
        try:
            ticket_table = getattr(models.MaterialTicket, "__tablename__", "material_tickets")
            row = db.execute(
                text(
                    f"SELECT origin_source, created_by_name, created_by_role "
                    f"FROM {ticket_table} WHERE ticket_number = :tno"
                ),
                {"tno": ticket_obj.ticket_number}
            ).mappings().first()
            if row:
                origin = row.get("origin_source")
                c_name = row.get("created_by_name")
                c_role = row.get("created_by_role")
        except Exception:
            db.rollback()

    if not c_name and getattr(ticket_obj, "coordinator_id", None):
        u = db.query(models.User).filter(models.User.id == ticket_obj.coordinator_id).first()
        if u:
            c_name = u.name
            c_role = c_role or u.role

    return {
        "origin_source": origin or "Site Coordinator",
        "created_by_name": c_name or "",
        "created_by_role": c_role or "Site Coordinator"
    }

# Helper to parse advance % and balance days even from free-text payment_terms
def extract_milestone_terms(payment_terms_str: str, explicit_adv: float = 0.0, explicit_days: int = 0):
    adv = float(explicit_adv or 0.0)
    days = int(explicit_days or 0)
    txt = str(payment_terms_str or "")

    if adv <= 0 and txt:
        pct_match = re.search(r"(\d+(?:\.\d+)?)\s*%\s*(?:advance|adv)", txt, re.IGNORECASE)
        if pct_match:
            adv = float(pct_match.group(1))

    if days <= 0 and txt:
        day_match = re.search(r"within\s*(\d+)\s*days|(\d+)\s*days", txt, re.IGNORECASE)
        if day_match:
            days = int(day_match.group(1) or day_match.group(2))
        elif re.search(r"1\s*month", txt, re.IGNORECASE):
            days = 30

    return adv, days

# Helper to read Update #2 PurchaseOrder extra columns safely via SQL
def get_po_extended_meta(db: Session, po_number: str) -> dict:
    if not po_number:
        return {}
    try:
        po_table = getattr(models.PurchaseOrder, "__tablename__", "purchase_orders")
        row = db.execute(
            text(
                f"SELECT arc_id, arc_number, advance_percentage, balance_due_days, "
                f"balance_due_date, balance_pm_status, balance_invoice_url, balance_remarks, "
                f"pi_uploaded_by, pi_uploaded_role, tax_invoice_uploaded_by, tax_invoice_uploaded_role "
                f"FROM {po_table} WHERE po_number = :pno"
            ),
            {"pno": po_number}
        ).mappings().first()
        return dict(row) if row else {}
    except Exception:
        db.rollback()
        return {}
    
def resolve_expense_metadata(db: Session, claim):
    p_code = getattr(claim, "project_code", "") or ""
    p_name = getattr(claim, "project_name", None)
    pm_id = getattr(claim, "assigned_pm_id", None)
    pm_name = getattr(claim, "project_manager_name", None)

    if p_name is None and not hasattr(models.ExpenseClaim, "project_name"):
        try:
            table_name = getattr(models.ExpenseClaim, "__tablename__", "expense_claims")
            row = db.execute(
                text(
                    f"SELECT expense_type, project_name, assigned_pm_id, project_manager_name, "
                    f"vendor_name, vendor_invoice_no, remarks, pm_remarks "
                    f"FROM {table_name} WHERE id = :cid"
                ),
                {"cid": claim.id}
            ).mappings().first()
            if row:
                return {
                    "expense_type": row.get("expense_type") or ("Vendor" if str(claim.emp_code or "").startswith("VND-") else "Employee"),
                    "project_name": row.get("project_name") or "",
                    "assigned_pm_id": row.get("assigned_pm_id"),
                    "project_manager_name": row.get("project_manager_name") or "",
                    "vendor_name": row.get("vendor_name") or (claim.emp_name if str(claim.emp_code or "").startswith("VND-") else ""),
                    "vendor_invoice_no": row.get("vendor_invoice_no") or (str(claim.emp_code or "").replace("VND-", "") if str(claim.emp_code or "").startswith("VND-") else ""),
                    "remarks": row.get("remarks") or "",
                    "pm_remarks": row.get("pm_remarks") or "",
                }
        except Exception:
            db.rollback()

    if (not p_name or not pm_name) and p_code:
        ref_ticket = db.query(models.MaterialTicket).filter(
            models.MaterialTicket.project_code == p_code
        ).order_by(models.MaterialTicket.id.desc()).first()
        if ref_ticket:
            if not p_name:
                p_name = ref_ticket.project_name
            if not pm_id and ref_ticket.assigned_project_manager_id:
                pm_id = ref_ticket.assigned_project_manager_id
            if not pm_name and ref_ticket.assigned_project_manager_id:
                pm_u = db.query(models.User).filter(models.User.id == ref_ticket.assigned_project_manager_id).first()
                if pm_u:
                    pm_name = pm_u.name

    is_vendor_fallback = str(getattr(claim, "emp_code", "") or "").startswith("VND-")
    exp_type = getattr(claim, "expense_type", None) or ("Vendor" if is_vendor_fallback else "Employee")
    v_name = getattr(claim, "vendor_name", None) or (claim.emp_name if exp_type == "Vendor" else "")
    v_inv = getattr(claim, "vendor_invoice_no", None) or (str(claim.emp_code or "").replace("VND-", "") if exp_type == "Vendor" else "")

    return {
        "expense_type": exp_type,
        "project_name": p_name or "",
        "assigned_pm_id": pm_id,
        "project_manager_name": pm_name or "",
        "vendor_name": v_name or "",
        "vendor_invoice_no": v_inv or "",
        "remarks": getattr(claim, "remarks", "") or "",
        "pm_remarks": getattr(claim, "pm_remarks", "") or "",
    }

# -------------------------------------------------------------------
# PYDANTIC INCOMING DATA VALIDATORS
# -------------------------------------------------------------------
class RequisitionRowItem(BaseModel):
    product_description: str
    make_brand: Optional[str] = None
    quantity: int
    purpose: Optional[str] = ""  
    item_type: Optional[str] = "Consumable"
    is_reimbursable: Optional[bool] = False

class CreateRequisitionPayload(BaseModel):
    project_code: str
    project_name: str
    coordinator_id: int
    category: str 
    assigned_site_manager_id: Optional[Union[int, str]] = None  
    assigned_project_manager_id: Optional[Union[int, str]] = None 
    items: List[RequisitionRowItem]
    is_manager_direct_route: Optional[bool] = False
    is_direct_purchase: Optional[bool] = False
    origin_source: Optional[str] = None
    created_by_name: Optional[str] = None
    created_by_role: Optional[str] = None

# 🎯 UPDATE #3: Direct Ticket Creation by Purchase Payload
class PurchaseDirectTicketPayload(BaseModel):
    project_code: str
    project_name: str
    creator_id: int
    creator_name: str
    creator_role: Optional[str] = "Purchase Executive"
    category: str
    assigned_project_manager_id: Union[int, str]
    assigned_site_manager_id: Optional[Union[int, str]] = None
    remarks: Optional[str] = ""
    items: List[RequisitionRowItem]

class DirectPOItemRow(BaseModel):
    product_description: str
    make_brand: Optional[str] = None
    quantity: int
    purpose: Optional[str] = "" 
    item_type: Optional[str] = "Consumable"
    vendor_name: str
    base_total_value: float
    gst_percentage: Optional[float] = 18.0
    net_amount_payable: float
    vendor_address: Optional[str] = ""
    vendor_contact: Optional[str] = ""
    vendor_email: Optional[str] = ""
    time_of_delivery: Optional[str] = "7 Days"
    delivery_address: Optional[str] = ""
    site_contact_person: Optional[str] = ""
    site_contact_phone: Optional[str] = ""
    special_terms: Optional[str] = ""
    quality_remarks: Optional[str] = ""
    file_url: Optional[str] = ""
    security_deposit_amount: Optional[float] = 0.0
    billing_trigger_date: Optional[int] = 5

class DirectPOPayload(BaseModel):
    project_code: str
    project_name: str
    creator_id: int
    creator_name: str
    category: str
    items: List[DirectPOItemRow]    

class UpdateRequisitionItem(BaseModel):
    item_index: int
    product_description: str
    make_brand: Optional[str] = None
    quantity: int
    purpose: Optional[str] = "" 
    is_reimbursable: Optional[bool] = False
    item_type: Optional[str] = "Consumable"  

class ProposeEditsPayload(BaseModel):
    user_name: str
    user_role: str
    remarks: str
    items: List[UpdateRequisitionItem]

class DualApprovalPayload(BaseModel):
    user_name: str
    user_role: str
    items: Optional[List[UpdateRequisitionItem]] = None 

class QuotationRowItem(BaseModel):
    item_index: Optional[int] = None
    vendor_name: str
    total_amount: Optional[float] = None
    total_price: Optional[float] = None
    product_description: Optional[str] = None
    make_brand: Optional[str] = None
    quantity: Optional[int] = None
    unit_price: Optional[float] = None
    gst_percentage: Optional[float] = None
    freight_charges: Optional[float] = None
    time_of_delivery: Optional[str] = None
    delivery_timeline: Optional[str] = None
    payment_terms: Optional[str] = None
    advance_percentage: Optional[float] = 0.0
    balance_due_days: Optional[int] = 0
    contract_start_date: Optional[date] = None
    contract_end_date: Optional[date] = None
    file_url: Optional[str] = None
    document_url: Optional[str] = None
    special_terms: Optional[str] = None
    quality_remarks: Optional[str] = None
    vendor_address: Optional[str] = None
    vendor_contact: Optional[str] = None
    vendor_email: Optional[str] = None
    delivery_address: Optional[str] = None
    site_contact_person: Optional[str] = None
    site_contact_phone: Optional[str] = None
    base_total_value: Optional[float] = 0.0
    net_amount_payable: Optional[float] = 0.0
    is_recurring: Optional[bool] = False
    recurring_type: Optional[str] = "FIXED_LEASE" 
    billing_cycle: Optional[str] = "MONTHLY"       
    contract_tenure_months: Optional[int] = 1
    monthly_rate: Optional[float] = 0.0
    approved_spending_cap: Optional[float] = 0.0
    security_deposit_amount: Optional[float] = 0.0
    billing_trigger_date: Optional[int] = 5

class SubmitQuotationsPayload(BaseModel):
    quotations: List[QuotationRowItem]
    items: Optional[List[UpdateRequisitionItem]] = None
    submitted_by_name: Optional[str] = "Procurement Desk Officer"
    submitted_by_role: Optional[str] = "Purchase Executive"

class FinanceApprovalPayload(BaseModel):
    user_name: str
    action: str 
    remarks: Optional[str] = None
    selected_bids: Optional[dict] = None  
    items: Optional[List[UpdateRequisitionItem]] = None 

class SaveTemplatePayload(BaseModel):
    html_content: str

# -------------------------------------------------------------------
# STAGE 0: LIVE PERSONNEL & SYSTEM DATA ROUTING
# -------------------------------------------------------------------
@app.get("/api/users/by-role", response_model=List[dict])
def get_active_users_by_role(role: str, db: Session = Depends(get_db)):
    users = db.query(models.User).filter(
        models.User.role == role,
        models.User.is_active == True
    ).order_by(models.User.name.asc()).all()
    return [{"id": u.id, "name": u.name, "email": u.email, "empcode": u.empcode} for u in users]

@app.get("/api/system/material-types", response_model=List[str])
def get_dynamic_material_types(db: Session = Depends(get_db)):
    types = db.query(models.TicketItem.item_type).distinct().all()
    unique_types = {t[0] for t in types if t[0]}
    unique_types.update(["Consumable", "Asset"])
    return sorted(list(unique_types))

# -------------------------------------------------------------------
# 🏢 MASTER PROJECT REGISTRY ENDPOINT
# -------------------------------------------------------------------
@app.get("/api/projects", response_model=List[dict])
def get_registered_projects(include_closed: bool = False, db: Session = Depends(get_db)):
    """Fetch distinct existing project codes, names, closure state, and assigned PMs for auto-fill & PM filtering."""
    closure_map = get_project_closure_map(db)
    tickets = db.query(
        models.MaterialTicket.project_code,
        models.MaterialTicket.project_name,
        models.MaterialTicket.assigned_project_manager_id
    ).order_by(models.MaterialTicket.id.desc()).all()

    proj_map = {}
    for code, name, pm_id in tickets:
        if code and name:
            norm = code.strip().upper()
            c_row = closure_map.get(norm, {})
            c_status = c_row.get("status") or "Active"
            is_closed = c_status == "PROJECT CLOSED"
            if not include_closed and is_closed:
                continue
            if norm not in proj_map:
                proj_map[norm] = {
                    "project_code": code.strip(),
                    "project_name": name.strip(),
                    "default_pm_id": pm_id,
                    "pm_ids": [pm_id] if pm_id else [],
                    "closure_status": c_status,
                    "is_closed": is_closed
                }
            else:
                if not proj_map[norm]["default_pm_id"] and pm_id:
                    proj_map[norm]["default_pm_id"] = pm_id
                if pm_id and pm_id not in proj_map[norm]["pm_ids"]:
                    proj_map[norm]["pm_ids"].append(pm_id)

    try:
        exp_table = getattr(models.ExpenseClaim, "__tablename__", "expense_claims")
        exp_rows = db.execute(
            text(f"SELECT project_code, project_name, assigned_pm_id FROM {exp_table}")
        ).mappings().all()
        for r in exp_rows:
            code = r.get("project_code")
            name = r.get("project_name")
            pm_id = r.get("assigned_pm_id")
            if code and name:
                norm = str(code).strip().upper()
                c_row = closure_map.get(norm, {})
                c_status = c_row.get("status") or "Active"
                is_closed = c_status == "PROJECT CLOSED"
                if not include_closed and is_closed:
                    continue
                if norm not in proj_map:
                    proj_map[norm] = {
                        "project_code": str(code).strip(),
                        "project_name": str(name).strip(),
                        "default_pm_id": pm_id,
                        "pm_ids": [pm_id] if pm_id else [],
                        "closure_status": c_status,
                        "is_closed": is_closed
                    }
                else:
                    if not proj_map[norm]["default_pm_id"] and pm_id:
                        proj_map[norm]["default_pm_id"] = pm_id
                    if pm_id and pm_id not in proj_map[norm]["pm_ids"]:
                        proj_map[norm]["pm_ids"].append(pm_id)
    except Exception:
        db.rollback()

    return list(proj_map.values())
# -------------------------------------------------------------------
# STAGE 1: SITE COORDINATOR & PURCHASE DIRECT ENTRY GATEWAY
# -------------------------------------------------------------------
@app.post("/api/requisitions", status_code=201)
def raise_material_requisition(
    payload: CreateRequisitionPayload, 
    background_tasks: BackgroundTasks, 
    db: Session = Depends(get_db)
):
    assert_project_is_open(db, payload.project_code)
    ticket_number = f"REQ-2026-{random.randint(100000, 999999)}"
    
    site_mgr_id = int(payload.assigned_site_manager_id) if payload.assigned_site_manager_id not in [None, "", "null"] else None
    proj_mgr_id = int(payload.assigned_project_manager_id) if payload.assigned_project_manager_id not in [None, "", "null"] else None
    creator_user = db.query(models.User).filter(models.User.id == payload.coordinator_id).first()
    c_name = payload.created_by_name or (creator_user.name if creator_user else f"User ID: {payload.coordinator_id}")
    c_role = payload.created_by_role or (creator_user.role if creator_user else "Site Coordinator")
    if payload.origin_source:
        origin_label = payload.origin_source
    elif payload.is_manager_direct_route:
        origin_label = "Purchase Direct" if c_role == "Purchase Executive" else "Manager Direct"
    elif payload.is_direct_purchase:
        origin_label = "Branch Quote Direct"
    else:
        origin_label = "Site Coordinator"
    
    if payload.is_manager_direct_route or payload.is_direct_purchase:
        initial_status = "Pending Sourcing"
    else:
        initial_status = "Vetting Active" if site_mgr_id else "Pending PM Vetting"
    
    master_ticket = models.MaterialTicket(
        ticket_number=ticket_number,
        project_code=payload.project_code.strip(),
        project_name=payload.project_name.strip(),
        coordinator_id=payload.coordinator_id,
        category=payload.category,
        assigned_site_manager_id=site_mgr_id,
        assigned_project_manager_id=proj_mgr_id,
        status=initial_status
    )
    if hasattr(master_ticket, "origin_source"):
        master_ticket.origin_source = origin_label
    if hasattr(master_ticket, "created_by_name"):
        master_ticket.created_by_name = c_name
    if hasattr(master_ticket, "created_by_role"):
        master_ticket.created_by_role = c_role
    db.add(master_ticket)
    
    for idx, row in enumerate(payload.items, start=1):
        db_item = models.TicketItem(
            ticket_number=ticket_number,
            item_index=idx,
            product_description=row.product_description,
            make_brand=row.make_brand,
            quantity=row.quantity,
            purpose=row.purpose or "Site Requirement",
            item_type=row.item_type,
            is_reimbursable=bool(row.is_reimbursable)
        )
        db.add(db_item)
        
    if payload.is_manager_direct_route:
        remarks_text = f"{origin_label} Request initiated by {c_name} ({c_role}). Routed directly to Purchasing Desk."
    elif payload.is_direct_purchase:
        remarks_text = f"Ticket raised by {c_name} ({c_role}) with local branch vendor quotation(s) attached."
    else:
        remarks_text = f"Material Sheet uploaded by {c_name}. Routed to {'Site Manager' if site_mgr_id else 'Project Manager'}."
        
    history = models.TicketHistory(
        ticket_number=ticket_number,
        user_name=c_name,
        action_taken="Ticket Raised",
        remarks=remarks_text
    )
    db.add(history)
    db.commit()
    try:
        ticket_table = getattr(models.MaterialTicket, "__tablename__", "material_tickets")
        db.execute(
            text(
                f"UPDATE {ticket_table} SET origin_source = :orig, "
                f"created_by_name = :cname, created_by_role = :crole WHERE ticket_number = :tno"
            ),
            {"orig": origin_label, "cname": c_name, "crole": c_role, "tno": ticket_number}
        )
        db.commit()
    except Exception:
        db.rollback()
    
    target_user_id = (site_mgr_id or proj_mgr_id) if not (payload.is_manager_direct_route or payload.is_direct_purchase) else None
    
    if target_user_id:
        target_user = db.query(models.User).filter(models.User.id == target_user_id).first()
        if target_user and target_user.email:
            background_tasks.add_task(
                send_workflow_email,
                recipient_email=target_user.email,
                recipient_name=target_user.name,
                subject="Action Required: New Material Requisition Pending Technical Vetting",
                ticket_number=ticket_number,
                project_name=payload.project_name,
                status=initial_status
            )
    
    return {"ticket_number": ticket_number, "status": initial_status, "origin_source": origin_label}

@app.post("/api/requisitions/purchase-direct", status_code=201)
def raise_purchase_direct_ticket(
    payload: PurchaseDirectTicketPayload,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db)
):
    # 🎯 UPDATE #5 HARD-STOP: Block direct Purchase tickets on closed projects
    assert_project_is_open(db, payload.project_code)

    if payload.assigned_project_manager_id in [None, "", "null"]:
        raise HTTPException(status_code=400, detail="Assigned Project Manager is mandatory for Purchase Direct tickets.")
    if not payload.items or len(payload.items) == 0:
        raise HTTPException(status_code=400, detail="At least one line item is required.")
    proj_mgr_id = int(payload.assigned_project_manager_id)
    site_mgr_id = int(payload.assigned_site_manager_id) if payload.assigned_site_manager_id not in [None, "", "null"] else None
    ticket_number = f"REQ-2026-{random.randint(100000, 999999)}"
    initial_status = "Pending Sourcing"
    origin_label = "Purchase Direct"
    master_ticket = models.MaterialTicket(
        ticket_number=ticket_number,
        project_code=payload.project_code.strip(),
        project_name=payload.project_name.strip(),
        coordinator_id=payload.creator_id,
        category=payload.category,
        assigned_site_manager_id=site_mgr_id,
        assigned_project_manager_id=proj_mgr_id,
        status=initial_status
    )
    if hasattr(master_ticket, "origin_source"):
        master_ticket.origin_source = origin_label
    if hasattr(master_ticket, "created_by_name"):
        master_ticket.created_by_name = payload.creator_name
    if hasattr(master_ticket, "created_by_role"):
        master_ticket.created_by_role = payload.creator_role or "Purchase Executive"
    db.add(master_ticket)
    for idx, row in enumerate(payload.items, start=1):
        db.add(models.TicketItem(
            ticket_number=ticket_number,
            item_index=idx,
            product_description=row.product_description,
            make_brand=row.make_brand or "",
            quantity=int(row.quantity) if row.quantity else 1,
            purpose=row.purpose or "Direct Purchase Procurement",
            item_type=row.item_type or "Consumable",
            is_reimbursable=bool(row.is_reimbursable)
        ))
    pm_user = db.query(models.User).filter(models.User.id == proj_mgr_id).first()
    pm_name = pm_user.name if pm_user else f"PM #{proj_mgr_id}"
    audit_note = (
        f"[Origin: Purchase Direct] Ticket raised directly by {payload.creator_name} ({payload.creator_role or 'Purchase Executive'}) "
        f"under Project {payload.project_code} — {payload.project_name} (Assigned PM: {pm_name}). "
        f"Routed immediately to Sourcing Inbox."
    )
    if payload.remarks and payload.remarks.strip():
        audit_note += f" Remarks: {payload.remarks.strip()}"
    db.add(models.TicketHistory(
        ticket_number=ticket_number,
        user_name=payload.creator_name,
        action_taken="Direct Ticket Raised by Purchase",
        remarks=audit_note
    ))
    db.commit()

    try:
        ticket_table = getattr(models.MaterialTicket, "__tablename__", "material_tickets")
        db.execute(
            text(
                f"UPDATE {ticket_table} SET origin_source = :orig, "
                f"created_by_name = :cname, created_by_role = :crole WHERE ticket_number = :tno"
            ),
            {
                "orig": origin_label,
                "cname": payload.creator_name,
                "crole": payload.creator_role or "Purchase Executive",
                "tno": ticket_number
            }
        )
        db.commit()
    except Exception:
        db.rollback()

    if pm_user and pm_user.email:
        background_tasks.add_task(
            send_workflow_email,
            recipient_email=pm_user.email,
            recipient_name=pm_user.name,
            subject=f"FYI: Direct Procurement Ticket {ticket_number} Raised by Purchase ({payload.project_code})",
            ticket_number=ticket_number,
            project_name=payload.project_name,
            status="Pending Sourcing (Purchase Direct)"
        )
    return {
        "ticket_number": ticket_number,
        "status": initial_status,
        "origin_source": origin_label,
        "project_manager": pm_name,
        "message": f"Direct Ticket {ticket_number} created and placed in Sourcing Inbox!"
    }


@app.post("/api/requisitions/direct-fast-track", status_code=201)
def raise_direct_manager_purchase_order(
    payload: DirectPOPayload, 
    background_tasks: BackgroundTasks, 
    db: Session = Depends(get_db)
):
    # 🎯 UPDATE #5 HARD-STOP: Block Fast-Track POs on closed projects
    assert_project_is_open(db, payload.project_code)

    ticket_number = f"REQ-2026-{random.randint(100000, 999999)}"
    po_number = f"PO-2026-{random.randint(100000, 999999)}"
    
    master_ticket = models.MaterialTicket(
        ticket_number=ticket_number,
        project_code=payload.project_code.strip(),
        project_name=payload.project_name.strip(),
        coordinator_id=payload.creator_id,  
        category=payload.category,
        assigned_project_manager_id=payload.creator_id,
        status="Awaiting Digital Signature"
    )
    if hasattr(master_ticket, "origin_source"):
        master_ticket.origin_source = "Manager Fast-Track"
    if hasattr(master_ticket, "created_by_name"):
        master_ticket.created_by_name = payload.creator_name
    if hasattr(master_ticket, "created_by_role"):
        master_ticket.created_by_role = "Project Manager"
    db.add(master_ticket)
    
    for idx, row in enumerate(payload.items, start=1):
        db_item = models.TicketItem(
            ticket_number=ticket_number,
            item_index=idx,
            product_description=row.product_description,
            make_brand=row.make_brand,
            quantity=row.quantity,
            purpose=row.purpose,
            item_type=row.item_type
        )
        db.add(db_item)
        
        db_quote = models.Quotation(
            ticket_number=ticket_number,
            item_index=idx,
            vendor_name=row.vendor_name,
            total_amount=row.net_amount_payable,
            product_description=row.product_description,
            make_brand=row.make_brand,
            quantity=row.quantity,
            unit_price=round(row.base_total_value / row.quantity, 2) if row.quantity else row.base_total_value,
            gst_percentage=row.gst_percentage,
            base_total_value=row.base_total_value,
            net_amount_payable=row.net_amount_payable,
            time_of_delivery=row.time_of_delivery,
            vendor_address=row.vendor_address,
            vendor_contact=row.vendor_contact,
            vendor_email=row.vendor_email,
            delivery_address=row.delivery_address,
            site_contact_person=row.site_contact_person,
            site_contact_phone=row.site_contact_phone,
            special_terms=row.special_terms,
            quality_remarks=row.quality_remarks,
            file_url=row.file_url,
            is_selected=True,
            security_deposit_amount=getattr(row, 'security_deposit_amount', 0.0),
            billing_trigger_date=getattr(row, 'billing_trigger_date', 5)
        )
        db.add(db_quote)
        
    new_po = models.PurchaseOrder(
        po_number=po_number,
        ticket_number=ticket_number,
        pdf_url=f"/storage/aarvi_pos/{po_number}.pdf"
    )
    db.add(new_po)
    
    db.add(models.TicketHistory(
        ticket_number=ticket_number,
        user_name=payload.creator_name,
        action_taken="Direct Fast-Track Execution",
        remarks=f"Manager Direct Request. Auto-compiled technical biddings and issued Draft PO {po_number} without intermediary clearance steps."
    ))
    
    db.commit()
    try:
        ticket_table = getattr(models.MaterialTicket, "__tablename__", "material_tickets")
        db.execute(
            text(
                f"UPDATE {ticket_table} SET origin_source = 'Manager Fast-Track', "
                f"created_by_name = :cname, created_by_role = 'Project Manager' WHERE ticket_number = :tno"
            ),
            {"cname": payload.creator_name, "tno": ticket_number}
        )
        db.commit()
    except Exception:
        db.rollback()
    
    creator_user = db.query(models.User).filter(models.User.id == payload.creator_id).first()
    if creator_user and creator_user.email:
        background_tasks.add_task(
            send_workflow_email,
            recipient_email=creator_user.email,
            recipient_name=creator_user.name,
            subject=f"Fast-Track PO {po_number} Issued & Pending Digital Seal",
            ticket_number=ticket_number,
            project_name=payload.project_name,
            status="Awaiting Digital Signature"
        )
        
    return {"ticket_number": ticket_number, "po_number": po_number, "status": "Awaiting Digital Signature"}

# -------------------------------------------------------------------
# STAGE 2: DUAL-SIGNATURE NEGOTIATION LOOP & VETTING ROUTING
# -------------------------------------------------------------------
@app.put("/api/requisitions/{ticket_number}/propose-edits")
def propose_ticket_edits(
    ticket_number: str, 
    payload: ProposeEditsPayload, 
    background_tasks: BackgroundTasks, 
    db: Session = Depends(get_db)
):
    ticket = db.query(models.MaterialTicket).filter(models.MaterialTicket.ticket_number == ticket_number).first()
    if not ticket: raise HTTPException(status_code=404, detail="Requisition not found.")
        
    db.query(models.TicketItem).filter(models.TicketItem.ticket_number == ticket_number).delete()
    for row in payload.items:
        db.add(models.TicketItem(
            ticket_number=ticket_number,
            item_index=row.item_index,
            product_description=row.product_description,
            make_brand=row.make_brand,
            quantity=row.quantity,
            purpose=row.purpose,
            is_reimbursable=row.is_reimbursable,
            item_type=row.item_type  
        ))
        
    if payload.user_role in ["Site Manager", "Project Manager"]:
        ticket.status = "Awaiting Coordinator Sign-Off"
    else:
        ticket.status = "Vetting Active" if ticket.assigned_site_manager_id else "Pending PM Vetting"
    
    db.add(models.TicketHistory(
        ticket_number=ticket_number,
        user_name=payload.user_name,
        action_taken="Proposed Counter-Edits",
        remarks=payload.remarks
    ))
    db.commit()
    
    coordinator = db.query(models.User).filter(models.User.id == ticket.coordinator_id).first()
    if coordinator and coordinator.email:
        background_tasks.add_task(
            send_workflow_email,
            recipient_email=coordinator.email,
            recipient_name=coordinator.name,
            subject=f"Action Required: Query / Counter-Edits Flagged on {ticket_number}",
            ticket_number=ticket_number,
            project_name=ticket.project_name,
            status=ticket.status
        )
        
    return {"ticket_number": ticket_number, "status": ticket.status}

@app.put("/api/requisitions/{ticket_number}/approve")
def dual_sign_approve(
    ticket_number: str, 
    payload: DualApprovalPayload, 
    background_tasks: BackgroundTasks, 
    db: Session = Depends(get_db)
):
    ticket = db.query(models.MaterialTicket).filter(models.MaterialTicket.ticket_number == ticket_number).first()
    if not ticket: raise HTTPException(status_code=404, detail="Requisition not found.")
    
    if payload.items:
        db.query(models.TicketItem).filter(models.TicketItem.ticket_number == ticket_number).delete()
        for row in payload.items:
            db.add(models.TicketItem(
                ticket_number=ticket_number,
                item_index=row.item_index,
                product_description=row.product_description,
                make_brand=row.make_brand,
                quantity=row.quantity,
                purpose=row.purpose,
                is_reimbursable=row.is_reimbursable,
                item_type=row.item_type
            ))
            
    remarks_text = f"List Approved & Locked by {payload.user_role}."
    
    if payload.user_role == "Site Manager":
        ticket.status = "Pending PM Vetting"
        remarks_text += " Site Manager approved. Routed to Project Manager for final technical vetting."
        
    elif payload.user_role == "Project Manager":
        ticket.status = "Pending Sourcing"
        remarks_text += " Technical Vetting complete. Dispatched directly to Purchasing Desk."
            
    elif payload.user_role == "Site Coordinator":
        last_edit = db.query(models.TicketHistory).filter(
            models.TicketHistory.ticket_number == ticket_number,
            models.TicketHistory.action_taken == "Proposed Counter-Edits"
        ).order_by(models.TicketHistory.id.desc()).first()
        
        if last_edit:
            last_editor = db.query(models.User).filter(models.User.name == last_edit.user_name).first()
            if last_editor and getattr(last_editor, 'role', '') == "Site Manager":
                ticket.status = "Pending PM Vetting"
                remarks_text += " Coordinator accepted Site Manager's counter-edits. Routed to Project Manager for final vetting."
            else:
                ticket.status = "Pending Sourcing"
                remarks_text += " Coordinator accepted Manager's counter-edits. Dispatched directly to Purchasing Desk."
        else:
            ticket.status = "Pending Sourcing"
            remarks_text += " Coordinator accepted Manager's counter-edits. Dispatched directly to Purchasing Desk."
            
    db.add(models.TicketHistory(
        ticket_number=ticket_number,
        user_name=payload.user_name,
        action_taken="Explicit Sign-Off Applied",
        remarks=remarks_text
    ))
    db.commit()
    
    if ticket.status == "Pending PM Vetting":
        pm = db.query(models.User).filter(models.User.id == ticket.assigned_project_manager_id).first()
        if pm and pm.email:
            background_tasks.add_task(
                send_workflow_email,
                recipient_email=pm.email,
                recipient_name=pm.name,
                subject=f"Action Required: Site Manager Approved - Pending PM Vetting for {ticket_number}",
                ticket_number=ticket_number,
                project_name=ticket.project_name,
                status="Pending PM Vetting"
            )
    if ticket.status == "Pending Sourcing":
        purchase_execs = db.query(models.User).filter(models.User.role == "Purchase Executive", models.User.is_active == True).all()
        for pe in purchase_execs:
            if pe.email:
                background_tasks.add_task(
                    send_workflow_email,
                    recipient_email=pe.email,
                    recipient_name=pe.name,
                    subject=f"Action Required: Vetting Cleared - Source Bids for {ticket_number}",
                    ticket_number=ticket_number,
                    project_name=ticket.project_name,
                    status="Pending Sourcing"
                )
                
    return {"ticket_number": ticket_number, "status": ticket.status}

# -------------------------------------------------------------------
# STAGE 3: PURCHASING DESK QUOTATION ATTACHMENT
# -------------------------------------------------------------------
@app.post("/api/upload-quote")
async def upload_coordinator_quote_document(file: UploadFile = File(...)):
    ext = os.path.splitext(file.filename)[1].lower()
    if ext not in [".pdf", ".doc", ".docx", ".png", ".jpg", ".jpeg"]:
        raise HTTPException(status_code=400, detail="Unsupported format. Only PDF, Word, and Images are allowed.")

    timestamp = get_ist_time().strftime("%Y%m%d_%H%M%S")
    public_id = f"BRANCH_QUOTE_{timestamp}_{random.randint(1000, 9999)}"
    try:
        upload_res = cloudinary.uploader.upload(
            file.file,
            public_id=public_id,
            folder="aarvi_quotations",
            resource_type="auto"
        )
        secure_url = upload_res.get("secure_url")
        return {
            "url": secure_url,
            "file_url": secure_url,
            "document_url": secure_url,
            "secure_url": secure_url
        }
    except Exception as e:
        logger.error(f"Cloudinary Branch Quotation Upload Failed: {str(e)}")
        raise HTTPException(status_code=500, detail="Failed to upload quotation document to cloud storage.")


@app.post("/api/upload/quotation")
async def upload_quotation_document(
    ticket_number: str,
    item_index: int,
    option_index: int,
    file: UploadFile = File(...)
):
    ext = os.path.splitext(file.filename)[1].lower()
    if ext not in [".pdf", ".doc", ".docx", ".png", ".jpg", ".jpeg"]:
        raise HTTPException(status_code=400, detail="Unsupported format. Only PDF, Word, and Images are allowed.")
    
    timestamp = get_ist_time().strftime("%Y%m%d_%H%M%S")
    public_id = f"QUOTE_{ticket_number}_ROW{item_index}_OPT{option_index}_{timestamp}"
    
    try:
        upload_res = cloudinary.uploader.upload(
            file.file,
            public_id=public_id,
            folder="aarvi_quotations",
            resource_type="auto"
        )
        return {"file_url": upload_res.get("secure_url")}
    except Exception as e:
        logger.error(f"Cloudinary Quotation Upload Failed: {str(e)}")
        raise HTTPException(status_code=500, detail="Failed to upload quotation document to cloud storage.")


@app.post("/api/requisitions/{ticket_number}/quotations")
def attach_vendor_quotations(
    ticket_number: str,
    request: Request,
    payload: SubmitQuotationsPayload, 
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db)
):
    ticket = db.query(models.MaterialTicket).filter(models.MaterialTicket.ticket_number == ticket_number).first()
    if not ticket:
        raise HTTPException(status_code=404, detail="Active requisition sheet not found.")
        
    if payload.items:
        for row in payload.items:
            db.query(models.TicketItem).filter(
                models.TicketItem.ticket_number == ticket_number,
                models.TicketItem.item_index == row.item_index
            ).update({
                "item_type": row.item_type,
                "quantity": row.quantity
            })

    ticket_items = db.query(models.TicketItem).filter(
        models.TicketItem.ticket_number == ticket_number
    ).order_by(models.TicketItem.item_index.asc()).all()
    total_ticket_qty = max(1, sum(int(ti.quantity or 1) for ti in ticket_items))

    jwt_user = getattr(request.state, "user", {}) or {}
    submitter_name = payload.submitted_by_name or jwt_user.get("name") or "Procurement Desk Officer"
    submitter_role = payload.submitted_by_role or jwt_user.get("role") or "Purchase Executive"
    if submitter_name == "Procurement Desk Officer" and jwt_user.get("name"):
        submitter_name = jwt_user["name"]
        submitter_role = jwt_user.get("role") or submitter_role

    highest_landed_total = 0.0
    any_unit_price_exceeds_2_5l = False 
    created_quotes = []
    
    for quote in payload.quotations:
        resolved_total = float(
            quote.total_amount if quote.total_amount is not None else (quote.total_price or 0.0)
        )
        resolved_delivery = quote.time_of_delivery or quote.delivery_timeline or "Standard Delivery"
        resolved_file = quote.file_url or quote.document_url or "No attachment provided"

        adv_pct, bal_days = extract_milestone_terms(
            quote.payment_terms,
            quote.advance_percentage or 0.0,
            quote.balance_due_days or 0
        )

        # Case A: Per-item quotation from PurchaseExecutiveDashboard (item_index is present)
        if quote.item_index is not None:
            db_quote = models.Quotation(
                ticket_number=ticket_number,
                item_index=quote.item_index,
                vendor_name=quote.vendor_name,
                total_amount=resolved_total,
                product_description=quote.product_description,
                make_brand=quote.make_brand,
                quantity=quote.quantity,
                unit_price=quote.unit_price,
                gst_percentage=quote.gst_percentage,
                freight_charges=quote.freight_charges,
                time_of_delivery=resolved_delivery,
                payment_terms=quote.payment_terms,
                contract_start_date=quote.contract_start_date,
                contract_end_date=quote.contract_end_date,
                file_url=resolved_file,
                special_terms=quote.special_terms,
                quality_remarks=quote.quality_remarks,
                vendor_address=quote.vendor_address,
                vendor_contact=quote.vendor_contact,
                vendor_email=quote.vendor_email,
                delivery_address=quote.delivery_address,
                site_contact_person=quote.site_contact_person,
                site_contact_phone=quote.site_contact_phone,
                base_total_value=quote.base_total_value if quote.base_total_value else resolved_total,
                net_amount_payable=quote.net_amount_payable if quote.net_amount_payable else resolved_total,
                is_recurring=quote.is_recurring,
                recurring_type=quote.recurring_type,
                billing_cycle=quote.billing_cycle,
                contract_tenure_months=quote.contract_tenure_months,
                monthly_rate=quote.monthly_rate,
                approved_spending_cap=quote.approved_spending_cap,
                security_deposit_amount=getattr(quote, 'security_deposit_amount', 0.0),
                billing_trigger_date=getattr(quote, 'billing_trigger_date', 5)
            )
            if hasattr(db_quote, "advance_percentage"):
                db_quote.advance_percentage = adv_pct
            if hasattr(db_quote, "balance_due_days"):
                db_quote.balance_due_days = bal_days
            db.add(db_quote)
            created_quotes.append((db_quote, adv_pct, bal_days))

            single_unit_price = float(quote.unit_price or 0.0)
            if single_unit_price > 250000:
                any_unit_price_exceeds_2_5l = True

        # Case B: Consolidated ticket quotation from SiteCoordinatorDashboard (item_index is None)
        else:
            raw_unit = float(quote.unit_price or 0.0)
            # If unit_price defaulted to total_price on a multi-unit order, compute true per-unit price
            if total_ticket_qty > 1 and abs(raw_unit - resolved_total) < 0.01:
                effective_highest_unit = round(resolved_total / total_ticket_qty, 2)
            else:
                effective_highest_unit = raw_unit if raw_unit > 0 else resolved_total

            if effective_highest_unit > 250000:
                any_unit_price_exceeds_2_5l = True

            target_items = ticket_items if ticket_items else [None]
            for pos, ti in enumerate(target_items):
                row_idx = ti.item_index if ti else 1
                row_qty = int(ti.quantity or 1) if ti else 1
                is_primary_row = (pos == 0)
                row_amt = resolved_total if is_primary_row else 0.0
                row_unit = round(row_amt / max(1, row_qty), 2) if is_primary_row else 0.0

                db_quote = models.Quotation(
                    ticket_number=ticket_number,
                    item_index=row_idx,
                    vendor_name=quote.vendor_name,
                    total_amount=row_amt,
                    product_description=ti.product_description if ti else (quote.product_description or "Site Material Package"),
                    make_brand=ti.make_brand if ti else quote.make_brand,
                    quantity=row_qty,
                    unit_price=row_unit,
                    gst_percentage=quote.gst_percentage or 0.0,
                    freight_charges=quote.freight_charges or 0.0,
                    time_of_delivery=resolved_delivery,
                    payment_terms=quote.payment_terms,
                    file_url=resolved_file,
                    special_terms=quote.special_terms or ("" if is_primary_row else "Bundled in consolidated vendor quotation (Item #1)"),
                    base_total_value=row_amt,
                    net_amount_payable=row_amt,
                    is_recurring=False
                )
                if hasattr(db_quote, "advance_percentage"):
                    db_quote.advance_percentage = adv_pct
                if hasattr(db_quote, "balance_due_days"):
                    db_quote.balance_due_days = bal_days
                db.add(db_quote)
                created_quotes.append((db_quote, adv_pct, bal_days))

        if quote.vendor_name:
            clean_name = quote.vendor_name.strip()
            existing_vendor = db.query(models.Vendor).filter(models.Vendor.name == clean_name).first()
            if not existing_vendor:
                new_vendor = models.Vendor(
                    name=clean_name,
                    address=quote.vendor_address or "",
                    contact_number=quote.vendor_contact or "",
                    email=quote.vendor_email or "",
                    is_active=True
                )
                db.add(new_vendor)
        
        if resolved_total > highest_landed_total:
            highest_landed_total = resolved_total
            
    exceeds_10l_total = highest_landed_total > 1000000
    requires_director_review = exceeds_10l_total or any_unit_price_exceeds_2_5l
    
    if not requires_director_review:
        ticket.status = "Pending Project Manager"
        routing_msg = f"[Submitted by {submitter_name} ({submitter_role})] Order matrix value (Highest Total: ₹{highest_landed_total:,.2f}) routed directly to Project Manager for mandatory clearance."
        
        target_pm = db.query(models.User).filter(models.User.id == ticket.assigned_project_manager_id).first()
        if target_pm and target_pm.email:
            background_tasks.add_task(
                send_workflow_email,
                recipient_email=target_pm.email,
                recipient_name=target_pm.name,
                subject=f"Commercial Approval Required: Quotations Attached for {ticket_number}",
                ticket_number=ticket_number,
                project_name=ticket.project_name,
                status=ticket.status
            )
    else: 
        ticket.status = "Pending Director"
        reasons = []
        if exceeds_10l_total:
            reasons.append(f"Highest Order Total (₹{highest_landed_total:,.2f}) > ₹10L")
        if any_unit_price_exceeds_2_5l:
            reasons.append("One or more items have an individual Unit Price exceeding ₹2.5L")
            
        routing_msg = f"[Submitted by {submitter_name} ({submitter_role})] High-value corporate order routed to Executive Director Board ({', '.join(reasons)})."
        
        directors = db.query(models.User).filter(models.User.role == "Director", models.User.is_active == True).all()
        for director in directors:
            if director.email:
                background_tasks.add_task(
                    send_workflow_email,
                    recipient_email=director.email,
                    recipient_name=director.name,
                    subject=f"High-Value Board Clearance Required for {ticket_number}",
                    ticket_number=ticket_number,
                    project_name=ticket.project_name,
                    status=ticket.status
                )
                
    db.add(models.TicketHistory(
        ticket_number=ticket_number,
        user_name=submitter_name,
        action_taken="Quotations Processed",
        remarks=routing_msg
    ))
    db.commit()
    try:
        quote_table = getattr(models.Quotation, "__tablename__", "quotations")
        for q_obj, adv_pct, bal_days in created_quotes:
            db.refresh(q_obj)
            db.execute(
                text(f"UPDATE {quote_table} SET advance_percentage = :adv, balance_due_days = :bday WHERE id = :qid"),
                {"adv": adv_pct, "bday": bal_days, "qid": q_obj.id}
            )
        db.commit()
    except Exception:
        db.rollback()
    return {"ticket_number": ticket_number, "status": ticket.status}
# =====================================================================
# 🎯 UPDATE #2A: ANNUAL RATE CONTRACTS (ARC VAULT & OPTION A DRAWDOWN)
# =====================================================================
@app.get("/api/arc-contracts", response_model=List[dict])
def get_all_arc_contracts(db: Session = Depends(get_db)):
    rows = db.execute(
        text("SELECT * FROM rate_contracts ORDER BY id DESC")
    ).mappings().all()
    return [
        {
            "id": r["id"],
            "arc_number": r["arc_number"],
            "vendor_name": r["vendor_name"],
            "vendor_address": r.get("vendor_address") or "",
            "vendor_contact": r.get("vendor_contact") or "",
            "vendor_email": r.get("vendor_email") or "",
            "product_description": r["product_description"],
            "make_brand": r.get("make_brand") or "",
            "unit_price": float(r["unit_price"] or 0),
            "gst_percentage": float(r.get("gst_percentage") or 18),
            "total_quantity": int(r["total_quantity"] or 0),
            "remaining_quantity": int(r["remaining_quantity"] or 0),
            "valid_from": r.get("valid_from") or "",
            "valid_until": r.get("valid_until") or "",
            "payment_terms": r.get("payment_terms") or "100% against Invoice on ARC Drawdown",
            "advance_percentage": float(r.get("advance_percentage") or 0),
            "balance_due_days": int(r.get("balance_due_days") or 0),
            "contract_file_url": r.get("contract_file_url"),
            "remarks": r.get("remarks") or "",
            "is_active": bool(r.get("is_active", True)),
            "created_by": r.get("created_by") or ""
        }
        for r in rows
    ]

@app.post("/api/arc-contracts", status_code=201)
async def register_new_arc_contract(
    vendor_name: str = Form(...),
    product_description: str = Form(...),
    unit_price: float = Form(...),
    total_quantity: int = Form(...),
    gst_percentage: float = Form(18.0),
    make_brand: str = Form(""),
    vendor_address: str = Form(""),
    vendor_contact: str = Form(""),
    vendor_email: str = Form(""),
    valid_from: str = Form(""),
    valid_until: str = Form(""),
    payment_terms: str = Form("100% against Invoice on ARC Drawdown"),
    advance_percentage: float = Form(0.0),
    balance_due_days: int = Form(0),
    remarks: str = Form(""),
    created_by: str = Form("Purchase Executive"),
    file: Optional[UploadFile] = File(None),
    db: Session = Depends(get_db)
):
    arc_number = f"ARC-{get_ist_time().strftime('%Y')}-{random.randint(1000, 9999)}"
    contract_file_url = None

    if file:
        ext = os.path.splitext(file.filename)[1].lower()
        if ext not in [".pdf", ".png", ".jpg", ".jpeg"]:
            raise HTTPException(status_code=400, detail="Allowed ARC contract file formats: PDF, PNG, JPG.")
        timestamp = get_ist_time().strftime("%Y%m%d_%H%M%S")
        try:
            upload_res = cloudinary.uploader.upload(
                file.file,
                public_id=f"{arc_number}_{timestamp}",
                folder="aarvi_arc_contracts",
                resource_type="auto"
            )
            contract_file_url = upload_res.get("secure_url")
        except Exception as e:
            logger.error(f"ARC contract upload failed: {str(e)}")
            raise HTTPException(status_code=500, detail="Failed to upload ARC document.")

    clean_vname = vendor_name.strip()
    if clean_vname and not db.query(models.Vendor).filter(models.Vendor.name == clean_vname).first():
        db.add(models.Vendor(
            name=clean_vname,
            address=vendor_address or "",
            contact_number=vendor_contact or "",
            email=vendor_email or "",
            is_active=True
        ))
        db.commit()

    db.execute(
        text("""
            INSERT INTO rate_contracts (
                arc_number, vendor_name, vendor_address, vendor_contact, vendor_email,
                product_description, make_brand, unit_price, gst_percentage,
                total_quantity, remaining_quantity, valid_from, valid_until,
                payment_terms, advance_percentage, balance_due_days,
                contract_file_url, remarks, is_active, created_by, created_at
            ) VALUES (
                :arc_no, :vname, :vaddr, :vcont, :vemail,
                :pdesc, :mbrand, :uprice, :gst,
                :tqty, :rqty, :vfrom, :vuntil,
                :pterms, :adv, :bday,
                :furl, :rem, TRUE, :cby, :cat
            )
        """),
        {
            "arc_no": arc_number,
            "vname": clean_vname,
            "vaddr": vendor_address,
            "vcont": vendor_contact,
            "vemail": vendor_email,
            "pdesc": product_description,
            "mbrand": make_brand,
            "uprice": unit_price,
            "gst": gst_percentage,
            "tqty": total_quantity,
            "rqty": total_quantity,
            "vfrom": valid_from,
            "vuntil": valid_until,
            "pterms": payment_terms,
            "adv": advance_percentage,
            "bday": balance_due_days,
            "furl": contract_file_url,
            "rem": remarks,
            "cby": created_by,
            "cat": get_ist_time()
        }
    )
    db.commit()
    return {"arc_number": arc_number, "message": "Annual Rate Contract saved successfully."}

@app.get("/api/arc-contracts/{arc_id}/drawdowns", response_model=List[dict])
def get_arc_drawdown_history(arc_id: int, db: Session = Depends(get_db)):
    rows = db.execute(
        text("SELECT * FROM rate_contract_drawdowns WHERE arc_id = :aid ORDER BY id DESC"),
        {"aid": arc_id}
    ).mappings().all()
    return [
        {
            "id": r["id"],
            "arc_number": r["arc_number"],
            "ticket_number": r["ticket_number"],
            "po_number": r.get("po_number") or "",
            "project_code": r.get("project_code") or "",
            "project_name": r.get("project_name") or "",
            "quantity_drawn": int(r["quantity_drawn"] or 0),
            "balance_after": int(r["balance_after"] or 0),
            "invoice_no": r.get("invoice_no") or "",
            "invoice_date": r.get("invoice_date") or "",
            "invoice_url": r.get("invoice_url"),
            "created_by": r.get("created_by") or "",
            "created_at": str(r.get("created_at"))[:16] if r.get("created_at") else ""
        }
        for r in rows
    ]

@app.post("/api/requisitions/{ticket_number}/arc-drawdown")
async def execute_arc_drawdown_for_ticket(
    ticket_number: str,
    background_tasks: BackgroundTasks,
    arc_id: int = Form(...),
    item_index: int = Form(...),
    quantity_drawn: int = Form(...),
    user_name: str = Form("Purchase Executive"),
    invoice_no: str = Form(""),
    invoice_date: str = Form(""),
    remarks: str = Form(""),
    file: Optional[UploadFile] = File(None),
    db: Session = Depends(get_db)
):
    ticket = db.query(models.MaterialTicket).filter(models.MaterialTicket.ticket_number == ticket_number).first()
    if not ticket:
        raise HTTPException(status_code=404, detail="Requisition ticket not found.")

    arc = db.execute(
        text("SELECT * FROM rate_contracts WHERE id = :aid"),
        {"aid": arc_id}
    ).mappings().first()
    if not arc:
        raise HTTPException(status_code=404, detail="ARC contract not found.")

    today_str = get_ist_time().strftime('%Y-%m-%d')
    if arc.get("valid_until") and str(arc["valid_until"]) < today_str:
        raise HTTPException(status_code=400, detail=f"ARC {arc['arc_number']} expired on {arc['valid_until']}.")

    rem_qty = int(arc["remaining_quantity"] or 0)
    if quantity_drawn <= 0 or quantity_drawn > rem_qty:
        raise HTTPException(
            status_code=400,
            detail=f"Requested {quantity_drawn} exceeds remaining ARC balance ({rem_qty})."
        )

    new_balance = rem_qty - quantity_drawn
    unit_rate = float(arc["unit_price"] or 0)
    gst_pct = float(arc.get("gst_percentage") or 18.0)
    base_val = round(unit_rate * quantity_drawn, 2)
    net_val = round(base_val * (1.0 + gst_pct / 100.0), 2)
    adv_pct = float(arc.get("advance_percentage") or 0.0)
    bal_days = int(arc.get("balance_due_days") or 0)
    p_terms = arc.get("payment_terms") or f"ARC {arc['arc_number']} Fixed-Rate Call-Off"

    invoice_url = None
    if file:
        ext = os.path.splitext(file.filename)[1].lower()
        if ext not in [".pdf", ".png", ".jpg", ".jpeg"]:
            raise HTTPException(status_code=400, detail="Only PDF/Image invoices allowed.")
        timestamp = get_ist_time().strftime("%Y%m%d_%H%M%S")
        try:
            up = cloudinary.uploader.upload(
                file.file,
                public_id=f"ARC_INV_{ticket_number}_{timestamp}",
                folder="aarvi_invoices",
                resource_type="auto"
            )
            invoice_url = up.get("secure_url")
        except Exception as e:
            logger.error(f"ARC invoice upload failed: {str(e)}")
            raise HTTPException(status_code=500, detail="Failed to upload vendor invoice.")

    db.execute(
        text("UPDATE rate_contracts SET remaining_quantity = :nbal WHERE id = :aid"),
        {"nbal": new_balance, "aid": arc_id}
    )

    db.query(models.TicketItem).filter(
        models.TicketItem.ticket_number == ticket_number,
        models.TicketItem.item_index == item_index
    ).update({"quantity": quantity_drawn})

    db.query(models.Quotation).filter(
        models.Quotation.ticket_number == ticket_number,
        models.Quotation.item_index == item_index
    ).delete()

    arc_quote = models.Quotation(
        ticket_number=ticket_number,
        item_index=item_index,
        vendor_name=arc["vendor_name"],
        vendor_address=arc.get("vendor_address") or "",
        vendor_contact=arc.get("vendor_contact") or "",
        vendor_email=arc.get("vendor_email") or "",
        product_description=arc["product_description"],
        make_brand=arc.get("make_brand") or "",
        quantity=quantity_drawn,
        unit_price=unit_rate,
        gst_percentage=gst_pct,
        base_total_value=base_val,
        total_amount=net_val,
        net_amount_payable=net_val,
        payment_terms=p_terms,
        time_of_delivery="Immediate (ARC Call-Off)",
        special_terms=f"Fulfilled via Annual Rate Contract {arc['arc_number']}. Remaining Pool: {new_balance}/{arc['total_quantity']}.",
        file_url=arc.get("contract_file_url") or "",
        is_selected=True
    )
    db.add(arc_quote)
    db.commit()
    db.refresh(arc_quote)

    try:
        quote_table = getattr(models.Quotation, "__tablename__", "quotations")
        db.execute(
            text(f"UPDATE {quote_table} SET advance_percentage = :adv, balance_due_days = :bday, arc_id = :aid, arc_number = :ano WHERE id = :qid"),
            {"adv": adv_pct, "bday": bal_days, "aid": arc_id, "ano": arc["arc_number"], "qid": arc_quote.id}
        )
        db.commit()
    except Exception:
        db.rollback()

    total_items_count = db.query(models.TicketItem).filter(models.TicketItem.ticket_number == ticket_number).count()
    selected_quotes_count = db.query(models.Quotation).filter(
        models.Quotation.ticket_number == ticket_number,
        models.Quotation.is_selected == True
    ).count()

    po_obj = db.query(models.PurchaseOrder).filter(models.PurchaseOrder.ticket_number == ticket_number).first()
    if not po_obj:
        po_number = f"CALLOFF-{arc['arc_number'].split('-')[-1]}-{random.randint(1000, 9999)}"
        po_obj = models.PurchaseOrder(
            po_number=po_number,
            ticket_number=ticket_number,
            pdf_url=arc.get("contract_file_url") or f"/storage/aarvi_pos/{po_number}.pdf",
            signed_po_url=arc.get("contract_file_url"),
            invoice_no=invoice_no,
            invoice_date=invoice_date,
            invoice_duration=p_terms,
            invoice_remark=remarks or f"ARC Drawdown ({quantity_drawn} units from {arc['arc_number']})",
            proforma_invoice_url=invoice_url,
            gst_status="Pending"
        )
        db.add(po_obj)
        db.commit()
    else:
        po_number = po_obj.po_number
        if invoice_no:
            po_obj.invoice_no = invoice_no
        if invoice_date:
            po_obj.invoice_date = invoice_date
        if invoice_url:
            po_obj.proforma_invoice_url = invoice_url
        db.commit()

    try:
        po_table = getattr(models.PurchaseOrder, "__tablename__", "purchase_orders")
        db.execute(
            text(
                f"UPDATE {po_table} SET arc_id = :aid, arc_number = :ano, "
                f"advance_percentage = :adv, balance_due_days = :bday WHERE po_number = :pno"
            ),
            {"aid": arc_id, "ano": arc["arc_number"], "adv": adv_pct, "bday": bal_days, "pno": po_number}
        )
        db.commit()
    except Exception:
        db.rollback()

    db.execute(
        text("""
            INSERT INTO rate_contract_drawdowns (
                arc_id, arc_number, ticket_number, po_number, project_code, project_name,
                item_index, quantity_drawn, balance_after, invoice_no, invoice_date,
                invoice_url, remarks, created_by, created_at
            ) VALUES (
                :aid, :ano, :tno, :pno, :pcode, :pname,
                :iidx, :qdrawn, :balafter, :invno, :invdt,
                :invurl, :rem, :cby, :cat
            )
        """),
        {
            "aid": arc_id,
            "ano": arc["arc_number"],
            "tno": ticket_number,
            "pno": po_number,
            "pcode": ticket.project_code,
            "pname": ticket.project_name,
            "iidx": item_index,
            "qdrawn": quantity_drawn,
            "balafter": new_balance,
            "invno": invoice_no,
            "invdt": invoice_date,
            "invurl": invoice_url,
            "rem": remarks,
            "cby": user_name,
            "cat": get_ist_time()
        }
    )

    ticket_completed_sourcing = selected_quotes_count >= total_items_count
    if ticket_completed_sourcing:
        if invoice_url or invoice_no:
            ticket.status = "PI Pending PM Approval"
            pm = db.query(models.User).filter(models.User.id == ticket.assigned_project_manager_id).first()
            if pm and pm.email:
                background_tasks.add_task(
                    send_workflow_email,
                    recipient_email=pm.email,
                    recipient_name=pm.name,
                    subject=f"ARC Call-Off Invoice Pending Approval: {po_number}",
                    ticket_number=ticket_number,
                    project_name=ticket.project_name,
                    status="PI Pending PM Approval"
                )
        else:
            ticket.status = "Dispatched"

    db.add(models.TicketHistory(
        ticket_number=ticket_number,
        user_name=user_name,
        action_taken=f"ARC Drawdown Executed ({arc['arc_number']})",
        remarks=(
            f"Deducted {quantity_drawn} units from {arc['arc_number']} ({arc['vendor_name']} @ ₹{unit_rate:,.2f}/unit). "
            f"Remaining Contract Pool: {new_balance}/{arc['total_quantity']}. Call-Off Ref: {po_number}."
        )
    ))
    db.commit()

    return {
        "message": f"Deducted {quantity_drawn} units from {arc['arc_number']} (Call-Off {po_number}).",
        "po_number": po_number,
        "remaining_quantity": new_balance,
        "ticket_completed_sourcing": ticket_completed_sourcing,
        "status": ticket.status
    }

# -------------------------------------------------------------------
# STAGE 4 & 5: MANAGEMENT SIGN-OFF
# -------------------------------------------------------------------
@app.post("/api/requisitions/{ticket_number}/action")
def process_financial_signoff(
    ticket_number: str, 
    payload: FinanceApprovalPayload, 
    background_tasks: BackgroundTasks, 
    db: Session = Depends(get_db)
):
    ticket = db.query(models.MaterialTicket).filter(models.MaterialTicket.ticket_number == ticket_number).first()
    if not ticket: raise HTTPException(status_code=404, detail="Requisition not found.")
    
    if payload.action == "Approve":
        if not payload.selected_bids:
            raise HTTPException(status_code=400, detail="You must select a winning bid for the items to approve.")
            
        if payload.items:
            for row in payload.items:
                db.query(models.TicketItem).filter(
                    models.TicketItem.ticket_number == ticket_number,
                    models.TicketItem.item_index == row.item_index
                ).update({"is_reimbursable": row.is_reimbursable,
                          "item_type": row.item_type})
                
        for item_idx_str, winning_vendor in payload.selected_bids.items():
            item_idx = int(item_idx_str)
            db.query(models.Quotation).filter(
                models.Quotation.ticket_number == ticket_number,
                models.Quotation.item_index == item_idx,
                models.Quotation.vendor_name == winning_vendor
            ).update({"is_selected": True})
            
        ticket.status = "Awaiting Digital Signature"
        po_number = f"PO-2026-{random.randint(100000, 999999)}"
        
        new_po = models.PurchaseOrder(
            po_number=po_number,
            ticket_number=ticket_number,
            pdf_url=f"/storage/aarvi_pos/{po_number}.pdf",
            gst_status="Pending" 
        )
        db.add(new_po)
        db.commit()

        winning_q = db.query(models.Quotation).filter(
            models.Quotation.ticket_number == ticket_number,
            models.Quotation.is_selected == True
        ).first()
        if winning_q:
            q_adv = float(getattr(winning_q, "advance_percentage", 0) or 0)
            q_days = int(getattr(winning_q, "balance_due_days", 0) or 0)
            if q_adv == 0 and q_days == 0:
                try:
                    q_table = getattr(models.Quotation, "__tablename__", "quotations")
                    q_row = db.execute(
                        text(f"SELECT advance_percentage, balance_due_days FROM {q_table} WHERE id = :qid"),
                        {"qid": winning_q.id}
                    ).mappings().first()
                    if q_row:
                        q_adv = float(q_row.get("advance_percentage") or 0)
                        q_days = int(q_row.get("balance_due_days") or 0)
                except Exception:
                    db.rollback()
            adv_pct, bal_days = extract_milestone_terms(winning_q.payment_terms, q_adv, q_days)
            try:
                po_table = getattr(models.PurchaseOrder, "__tablename__", "purchase_orders")
                db.execute(
                    text(
                        f"UPDATE {po_table} SET advance_percentage = :adv, balance_due_days = :bday, "
                        f"invoice_duration = COALESCE(NULLIF(invoice_duration, ''), :pterms) "
                        f"WHERE po_number = :pno"
                    ),
                    {"adv": adv_pct, "bday": bal_days, "pterms": winning_q.payment_terms or "", "pno": po_number}
                )
                db.commit()
            except Exception:
                db.rollback()

        remarks_text = f"Budget cleared by {payload.user_name}. Winning vendor bids locked. Draft PO template {po_number} generated and sent to Purchasing Department."
        
        purchase_execs = db.query(models.User).filter(models.User.role == "Purchase Executive", models.User.is_active == True).all()
        for pe in purchase_execs:
            if pe.email:
                background_tasks.add_task(
                    send_workflow_email,
                    recipient_email=pe.email,
                    recipient_name=pe.name,
                    subject=f"Budget Cleared: Draft PO for {ticket_number} Ready for Digital Signature",
                    ticket_number=ticket_number,
                    project_name=ticket.project_name,
                    status="Awaiting Digital Signature"
                )
                
    elif payload.action == "Raise Query":
        ticket.status = "Query Raised"
        remarks_text = f"Query flagged by {payload.user_name}: {payload.remarks}"
        
        coordinator = db.query(models.User).filter(models.User.id == ticket.coordinator_id).first()
        if coordinator and coordinator.email:
            background_tasks.add_task(
                send_workflow_email,
                recipient_email=coordinator.email,
                recipient_name=coordinator.name,
                subject=f"Action Required: Query Flagged by Management on {ticket_number}",
                ticket_number=ticket_number,
                project_name=ticket.project_name,
                status="Query Raised"
            )
            
    else:
        raise HTTPException(status_code=400, detail="Invalid operational action type.")
        
    db.add(models.TicketHistory(
        ticket_number=ticket_number,
        user_name=payload.user_name,
        action_taken=payload.action,
        remarks=remarks_text
    ))
    db.commit()
    return {"ticket_number": ticket_number, "status": ticket.status}

# -------------------------------------------------------------------
# STAGE 6: PURCHASE ORDER DIGITAL SIGNATURE COMPLETION
# -------------------------------------------------------------------
@app.post("/api/purchase-orders/{po_number}/sign")
def sign_and_finalize_purchase_order(po_number: str, payload: DualApprovalPayload, db: Session = Depends(get_db)):
    po = db.query(models.PurchaseOrder).filter(models.PurchaseOrder.po_number == po_number).first()
    if not po:
        raise HTTPException(status_code=404, detail="Purchase Order records not found.")
        
    ticket = db.query(models.MaterialTicket).filter(models.MaterialTicket.ticket_number == po.ticket_number).first()
    if ticket:
        ticket.status = "Approved"
        
    db.add(models.TicketHistory(
        ticket_number=po.ticket_number,
        user_name=payload.user_name,
        action_taken="Explicit Sign-Off Applied", 
        remarks=f"PO Sealed & Dispatched: Purchase Order {po_number} digitally verified, sealed, and released for logistics tracking by {payload.user_name}."
    ))
    db.commit()
    return {"po_number": po_number, "status": "Approved"}

# -------------------------------------------------------------------
# SYNCHRONIZATION ENDPOINTS
# -------------------------------------------------------------------
@app.get("/api/requisitions/pending-vetting/{manager_id}", response_model=List[dict])
def get_pending_vetting_tickets(manager_id: int, db: Session = Depends(get_db)):
    tickets = db.query(models.MaterialTicket).filter(
        or_(
            (models.MaterialTicket.assigned_site_manager_id == manager_id) & 
            (models.MaterialTicket.status.in_(["Vetting Active", "Approved by Coordinator"])),
            
            (models.MaterialTicket.assigned_project_manager_id == manager_id) & 
            (models.MaterialTicket.status == "Pending PM Vetting"),
            
            (models.MaterialTicket.assigned_site_manager_id == None) & 
            (models.MaterialTicket.status.in_(["Vetting Active", "Approved by Coordinator"]))
        )
    ).order_by(models.MaterialTicket.created_at.desc()).all()
    
    response = []
    for t in tickets:
        orig_meta = get_ticket_origin_meta(db, t)
        coordinator = db.query(models.User).filter(models.User.id == t.coordinator_id).first()
        coordinator_name = orig_meta["created_by_name"] or (coordinator.name if coordinator else "Unknown Coordinator")
        
        response.append({
            "ticket_number": t.ticket_number, 
            "project_code": t.project_code, 
            "project_name": t.project_name, 
            "status": t.status,
            "category": t.category,
            "raised_by": coordinator_name,
            "origin_source": orig_meta["origin_source"]
        })
        
    return response

@app.get("/api/requisitions/pending-handshake/{coordinator_id}", response_model=List[dict])
def get_coordinator_handshake_queue(coordinator_id: int, db: Session = Depends(get_db)):
    tickets = db.query(models.MaterialTicket).filter(
        models.MaterialTicket.coordinator_id == coordinator_id,
        models.MaterialTicket.status.in_(["Awaiting Coordinator Sign-Off", "Approved by Manager"])
    ).order_by(models.MaterialTicket.created_at.desc()).all()
    
    return [{"ticket_number": t.ticket_number, "project_name": t.project_name, "status": t.status, "category": t.category} for t in tickets]

@app.get("/api/requisitions/{ticket_number}/items", response_model=List[dict])
def get_ticket_line_items(ticket_number: str, db: Session = Depends(get_db)):
    items = db.query(models.TicketItem).filter(models.TicketItem.ticket_number == ticket_number).order_by(models.TicketItem.item_index.asc()).all()
    return [{"item_index": i.item_index, "product_description": i.product_description, "make_brand": i.make_brand, "quantity": i.quantity, "purpose": i.purpose, "is_reimbursable": i.is_reimbursable, "item_type": getattr(i, 'item_type', 'Consumable')} for i in items]

@app.get("/api/requisitions/{ticket_number}/history", response_model=List[dict])
def get_ticket_history_logs(ticket_number: str, db: Session = Depends(get_db)):
    logs = db.query(models.TicketHistory).filter(models.TicketHistory.ticket_number == ticket_number).order_by(models.TicketHistory.timestamp.desc()).all()
    return [{"user_name": l.user_name, "action_taken": l.action_taken, "remarks": l.remarks, "timestamp": str(l.timestamp)} for l in logs]

@app.get("/api/requisitions/pending-purchase-approval", response_model=List[dict])
def get_pending_purchase_approval_tickets(db: Session = Depends(get_db)):
    tickets = db.query(models.MaterialTicket).filter(
        models.MaterialTicket.status == "Pending Purchase Approval"
    ).order_by(models.MaterialTicket.created_at.desc()).all()
    
    return [{"ticket_number": t.ticket_number, "project_code": t.project_code, "project_name": t.project_name, "status": t.status, "category": t.category} for t in tickets]

@app.get("/api/requisitions/coordinator-history/{coordinator_id}", response_model=List[dict])
def get_coordinator_completed_history(coordinator_id: int, db: Session = Depends(get_db)):
    tickets = db.query(models.MaterialTicket).filter(
        models.MaterialTicket.coordinator_id == coordinator_id,
        models.MaterialTicket.status != "Awaiting Coordinator Sign-Off"
    ).order_by(models.MaterialTicket.created_at.desc()).all()
    
    response = []
    for t in tickets:
        log = db.query(models.TicketHistory).filter(
            models.TicketHistory.ticket_number == t.ticket_number,
            models.TicketHistory.action_taken.in_(["Ticket Raised", "Explicit Sign-Off Applied", "Direct Ticket Raised by Purchase"])
        ).order_by(models.TicketHistory.id.desc()).first()
        
        response.append({
            "ticket_number": t.ticket_number,
            "project_code": t.project_code,
            "project_name": t.project_name,
            "status": t.status,
            "category": t.category, 
            "action_date": str(log.timestamp.strftime('%d-%m-%Y %H:%M')) if log else "Date Unavailable"
        })
    return response

@app.get("/api/requisitions/manager-history/{manager_id}", response_model=List[dict])
def get_manager_vetted_history_ledger(manager_id: int, db: Session = Depends(get_db)):
    tickets = db.query(models.MaterialTicket).filter(
        or_(
            models.MaterialTicket.assigned_site_manager_id == manager_id,
            models.MaterialTicket.assigned_site_manager_id == None
        ),
        models.MaterialTicket.status.notin_(["Vetting Active", "Awaiting Coordinator Sign-Off", "Approved by Manager"])
    ).order_by(models.MaterialTicket.created_at.desc()).all()
    
    response = []
    for t in tickets:
        log = db.query(models.TicketHistory).filter(
            models.TicketHistory.ticket_number == t.ticket_number,
            models.TicketHistory.action_taken == "Explicit Sign-Off Applied"
        ).order_by(models.TicketHistory.id.desc()).first()
        
        response.append({
            "ticket_number": t.ticket_number,
            "project_code": t.project_code,
            "project_name": t.project_name,
            "status": t.status,
            "category": t.category,
            "created_at": str(t.created_at.strftime('%d-%m-%Y %H:%M')) if t.created_at else "N/A",
            "action_date": str(log.timestamp.strftime('%d-%m-%Y %H:%M')) if log else "Date Unavailable"
        })
    return response

@app.get("/api/requisitions/pending-sourcing", response_model=List[dict])
def get_pending_sourcing_tickets(db: Session = Depends(get_db)):
    tickets = db.query(models.MaterialTicket).filter(
        models.MaterialTicket.status == "Pending Sourcing"
    ).order_by(models.MaterialTicket.created_at.desc()).all()
    
    response = []
    for t in tickets:
        orig_meta = get_ticket_origin_meta(db, t)
        pm_u = db.query(models.User).filter(models.User.id == t.assigned_project_manager_id).first()
        response.append({
            "ticket_number": t.ticket_number,
            "project_code": t.project_code,
            "project_name": t.project_name,
            "status": t.status,
            "category": t.category,
            "origin_source": orig_meta["origin_source"],
            "created_by_name": orig_meta["created_by_name"],
            "created_by_role": orig_meta["created_by_role"],
            "project_manager": pm_u.name if pm_u else ""
        })
    return response

@app.get("/api/requisitions/purchase-history", response_model=List[dict])
def get_purchase_history(db: Session = Depends(get_db)):
    tickets = db.query(models.MaterialTicket).filter(
        models.MaterialTicket.status.in_([
            "Pending Project Manager", "Pending Director", "Awaiting Digital Signature", 
            "Approved", "Dispatched", "PI Pending PM Approval", "PI Approved - Sent to Accounts",
            "Balance Pending PM Approval", "Balance Approved - Sent to Accounts",
            "Partially Disbursed", "Partially Delivered", "Material Discrepancy Raised",
            "Delivered - GRN Logged", "Closed / Completed", "Extra Usage - Pending Purchase"
        ])
    ).order_by(models.MaterialTicket.created_at.desc()).all()
    
    response = []
    for t in tickets:
        orig_meta = get_ticket_origin_meta(db, t)
        log = db.query(models.TicketHistory).filter(
            models.TicketHistory.ticket_number == t.ticket_number,
            models.TicketHistory.action_taken.in_([
                "Quotations Processed", "PO Digitally Signed", "Explicit Sign-Off Applied",
                "Proforma Invoice Uploaded", "Direct Ticket Raised by Purchase"
            ])
        ).order_by(models.TicketHistory.id.desc()).first()
        
        response.append({
            "ticket_number": t.ticket_number,
            "project_code": t.project_code,
            "project_name": t.project_name,
            "status": t.status,
            "action_date": str(log.timestamp.strftime('%d-%m-%Y %H:%M')) if log else "Date Unavailable",
            "category": t.category,
            "origin_source": orig_meta["origin_source"],
            "created_by_name": orig_meta["created_by_name"]
        })
    return response

@app.get("/api/requisitions/pending-management-approval/{manager_id}", response_model=List[dict])
def get_pending_management_approval_tickets(manager_id: int, db: Session = Depends(get_db)):
    user = db.query(models.User).filter(models.User.id == manager_id).first()
    is_director = getattr(user, "role", "") == "Director"
    if is_director:
        tickets = db.query(models.MaterialTicket).filter(
            models.MaterialTicket.status.in_(["Pending Director", "Query Raised"])
        ).order_by(models.MaterialTicket.created_at.desc()).all()
    else:
        tickets = db.query(models.MaterialTicket).filter(
            or_(
                models.MaterialTicket.assigned_project_manager_id == manager_id,
                models.MaterialTicket.assigned_project_manager_id == None
            ),
            models.MaterialTicket.status.in_([
                "Pending Project Manager",
                "Query Raised",
                "PI Pending PM Approval",
                "Balance Pending PM Approval"
            ])
        ).order_by(models.MaterialTicket.created_at.desc()).all()
        
    response = []
    for t in tickets:
        orig_meta = get_ticket_origin_meta(db, t)
        response.append({
            "ticket_number": t.ticket_number,
            "project_code": t.project_code,
            "project_name": t.project_name,
            "status": t.status,
            "category": t.category,
            "origin_source": orig_meta["origin_source"],
            "created_by_name": orig_meta["created_by_name"]
        })
    return response
   
@app.get("/api/requisitions/pm-history/{manager_id}", response_model=List[dict])
def get_pm_history(manager_id: int, db: Session = Depends(get_db)):
    tickets = db.query(models.MaterialTicket).filter(
        or_(
            models.MaterialTicket.assigned_project_manager_id == manager_id,
            models.MaterialTicket.assigned_project_manager_id == None
        ),
        models.MaterialTicket.status.in_([
            "Pending Director", "Awaiting Digital Signature", "Approved", 
            "Dispatched", "PI Pending PM Approval", "PI Approved - Sent to Accounts",
            "Balance Pending PM Approval", "Balance Approved - Sent to Accounts",
            "Partially Disbursed", "Partially Delivered", "Material Discrepancy Raised",
            "Delivered - GRN Logged", "Closed / Completed"
        ])
    ).order_by(models.MaterialTicket.created_at.desc()).all()
    
    response = []
    for t in tickets:
        orig_meta = get_ticket_origin_meta(db, t)
        log = db.query(models.TicketHistory).filter(
            models.TicketHistory.ticket_number == t.ticket_number,
            models.TicketHistory.action_taken.in_(["Approve", "Proforma Invoice Approved", "Milestone Balance Approved"])
        ).order_by(models.TicketHistory.id.desc()).first()
        
        response.append({
            "ticket_number": t.ticket_number,
            "project_code": t.project_code,
            "project_name": t.project_name,
            "status": t.status,
            "origin_source": orig_meta["origin_source"],
            "approval_date": str(log.timestamp.strftime('%d-%m-%Y %H:%M')) if log else "Date Unavailable"
        })
    return response

@app.get("/api/requisitions/director-history", response_model=List[dict])
def get_director_history(db: Session = Depends(get_db)):
    tickets = db.query(models.MaterialTicket).filter(
        models.MaterialTicket.status.in_(["Awaiting Digital Signature", "Approved", "Dispatched", "Delivered - GRN Logged", "Closed / Completed"])
    ).order_by(models.MaterialTicket.created_at.desc()).all()
    
    response = []
    for t in tickets:
        orig_meta = get_ticket_origin_meta(db, t)
        log = db.query(models.TicketHistory).filter(
            models.TicketHistory.ticket_number == t.ticket_number,
            models.TicketHistory.action_taken == "Approve"
        ).order_by(models.TicketHistory.id.desc()).first()
        
        response.append({
            "ticket_number": t.ticket_number,
            "project_code": t.project_code,
            "project_name": t.project_name,
            "status": t.status,
            "origin_source": orig_meta["origin_source"],
            "approval_date": str(log.timestamp.strftime('%d-%m-%Y %H:%M')) if log else "Date Unavailable"
        })
    return response

@app.get("/api/requisitions/{ticket_number}/quotations", response_model=List[dict])
def get_ticket_vendor_quotations(ticket_number: str, db: Session = Depends(get_db)):
    quotes = db.query(models.Quotation).filter(models.Quotation.ticket_number == ticket_number).all()
    return [
        {
            "item_index": q.item_index,
            "vendor_name": q.vendor_name,
            "total_amount": float(q.total_amount),
            "product_description": q.product_description,
            "make_brand": q.make_brand,
            "quantity": q.quantity,
            "unit_price": float(q.unit_price or 0),
            "payment_terms": q.payment_terms,
            "time_of_delivery": q.time_of_delivery,
            "special_terms": q.special_terms,
            "is_selected": q.is_selected,
            "quality_remarks": q.quality_remarks,
            "vendor_address": q.vendor_address,
            "vendor_contact": q.vendor_contact,
            "vendor_email": q.vendor_email,
            "delivery_address": q.delivery_address,
            "site_contact_person": q.site_contact_person,
            "site_contact_phone": q.site_contact_phone,
            "file_url": q.file_url,
            "base_total_value": float(q.base_total_value or 0),
            "net_amount_payable": float(q.net_amount_payable or 0)
        } for q in quotes
    ]

@app.get("/api/purchase-orders/pending-signature", response_model=List[dict])
def get_purchase_orders_awaiting_signature(db: Session = Depends(get_db)):
    orders = db.query(
        models.PurchaseOrder, 
        models.MaterialTicket
    ).join(
        models.MaterialTicket, models.PurchaseOrder.ticket_number == models.MaterialTicket.ticket_number
    ).filter(models.MaterialTicket.status == "Awaiting Digital Signature").all()
    
    response = []
    for po_obj, ticket_obj in orders:
        orig_meta = get_ticket_origin_meta(db, ticket_obj)
        winning_quotes = db.query(models.Quotation).filter(
            models.Quotation.ticket_number == po_obj.ticket_number,
            models.Quotation.is_selected == True
        ).all()
        
        grand_total = sum(q.total_amount for q in winning_quotes)
        vendor_names = list(set(q.vendor_name for q in winning_quotes))
        primary_vendor = vendor_names[0] if vendor_names else "Pending Vendor Linking"
        if len(vendor_names) > 1:
            primary_vendor += f" (+{len(vendor_names)-1} more)"
            
        response.append({
            "po_number": po_obj.po_number,
            "ticket_number": po_obj.ticket_number,
            "vendor_name": primary_vendor,
            "grand_total": float(grand_total),
            "project_name": ticket_obj.project_name,
            "project_code": ticket_obj.project_code,
            "status": "Awaiting Digital Signature",
            "approved_by": "Pending Executive Seal",
            "category": ticket_obj.category,
            "origin_source": orig_meta["origin_source"]
        })
        
    return response

# -------------------------------------------------------------------
# 💾 SAVE & LOAD EDITED PO HTML TEMPLATES (Supports PO or REQ Ref)
# -------------------------------------------------------------------
@app.put("/api/purchase-orders/{ref_id}/template")
def save_po_template(ref_id: str, payload: SaveTemplatePayload, db: Session = Depends(get_db)):
    clean_ref = re.sub(r"[^A-Za-z0-9_\-]", "", ref_id)
    try:
        db.execute(
            text("""
                INSERT INTO po_templates (ref_id, html_content, updated_at)
                VALUES (:rid, :html, :uat)
                ON CONFLICT (ref_id)
                DO UPDATE SET html_content = EXCLUDED.html_content, updated_at = EXCLUDED.updated_at
            """),
            {"rid": clean_ref, "html": payload.html_content, "uat": get_ist_time()}
        )
        db.commit()
        return {"message": "PO Template saved securely to database."}
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=500, detail=f"Failed to save template: {str(e)}")


@app.get("/api/purchase-orders/{ref_id}/template")
def get_po_template(ref_id: str, db: Session = Depends(get_db)):
    clean_ref = re.sub(r"[^A-Za-z0-9_\-]", "", ref_id)
    try:
        row = db.execute(
            text("SELECT html_content FROM po_templates WHERE ref_id = :rid"),
            {"rid": clean_ref}
        ).mappings().first()
        if row and row.get("html_content"):
            return {"html_content": row["html_content"]}
    except Exception:
        db.rollback()

    file_path = os.path.join("storage/po_templates", f"{clean_ref}.html")
    if os.path.exists(file_path):
        with open(file_path, "r", encoding="utf-8") as f:
            return {"html_content": f.read()}
    return {"html_content": None}
# -------------------------------------------------------------------
# 🎯 1. NATIVE PDF ENDPOINT (Pure Python - Full T&C Template)
# -------------------------------------------------------------------
@app.get("/api/purchase-orders/{po_number}/download-pdf")
def generate_native_vector_pdf(po_number: str, db: Session = Depends(get_db)):
    po = db.query(models.PurchaseOrder).filter(models.PurchaseOrder.po_number == po_number).first()
    if not po: raise HTTPException(status_code=404, detail="Purchase Order not found.")
        
    ticket = db.query(models.MaterialTicket).filter(models.MaterialTicket.ticket_number == po.ticket_number).first()
    winning_quotes = db.query(models.Quotation).filter(models.Quotation.ticket_number == po.ticket_number, models.Quotation.is_selected == True).all()
    if not winning_quotes:
        winning_quotes = db.query(models.Quotation).filter(models.Quotation.ticket_number == po.ticket_number).all()
        
    primary_quote = winning_quotes[0] if winning_quotes else None
    
    vendor_name = getattr(primary_quote, 'vendor_name', None) or "N/A"
    vendor_address = getattr(primary_quote, 'vendor_address', None) or "Address Not Provided"
    vendor_contact = getattr(primary_quote, 'vendor_contact', None) or "N/A"
    vendor_email = getattr(primary_quote, 'vendor_email', None) or "N/A"
    payment_terms = getattr(primary_quote, 'payment_terms', None) or "100% Payment shall be paid after receipt of material at site."
    time_of_delivery = getattr(primary_quote, 'time_of_delivery', None) or "2-3 Days"
    site_contact = getattr(primary_quote, 'site_contact_person', None) or "Site Coordinator"
    site_phone = getattr(primary_quote, 'site_contact_phone', None) or "N/A"
    delivery_address = getattr(primary_quote, 'delivery_address', None) or "Address Pending"
    contract_date = getattr(primary_quote, 'contract_start_date', None)
    contract_date_str = contract_date.strftime('%d/%m/%Y') if contract_date else "Recently Submitted"
    project_name = ticket.project_name if ticket else "N/A"
    base_total = sum(float(q.base_total_value or 0) for q in winning_quotes)
    net_total = sum(float(q.net_amount_payable or q.total_amount or 0) for q in winning_quotes)
    gst_adj = net_total - base_total
    
    category = ticket.category if ticket else "GOODS"
    is_subscription = category == "SUBSCRIPTION"
    title_text = "IT & SOFTWARE SUBSCRIPTION AGREEMENT" if is_subscription else "PURCHASE ORDER"

    def number_to_words(num):
        if num == 0: return 'Zero'
        ones = ['', 'One ', 'Two ', 'Three ', 'Four ', 'Five ', 'Six ', 'Seven ', 'Eight ', 'Nine ', 'Ten ', 'Eleven ', 'Twelve ', 'Thirteen ', 'Fourteen ', 'Fifteen ', 'Sixteen ', 'Seventeen ', 'Eighteen ', 'Nineteen ']
        tens = ['', '', 'Twenty ', 'Thirty ', 'Forty ', 'Fifty ', 'Sixty ', 'Seventy ', 'Eighty ', 'Ninety ']
        def convert_less_thousand(n):
            s = ''
            if n >= 100: s += ones[int(n // 100)] + 'Hundred '; n %= 100
            if n >= 20: s += tens[int(n // 10)]; n %= 10
            if n > 0: s += ones[int(n)]
            return s
        str_val = ''
        crore = int(num // 10000000); num %= 10000000
        lakh = int(num // 100000); num %= 100000
        thousand = int(num // 1000); num %= 1000
        if crore > 0: str_val += convert_less_thousand(crore) + 'Crore '
        if lakh > 0: str_val += convert_less_thousand(lakh) + 'Lakh '
        if thousand > 0: str_val += convert_less_thousand(thousand) + 'Thousand '
        if num > 0: str_val += convert_less_thousand(num)
        return str_val.strip() + ' Only'
        
    amount_in_words = f"Rupees {number_to_words(int(round(net_total)))}"
    
    table_rows_html = ""
    for idx, q in enumerate(winning_quotes, start=1):
        qty = q.quantity or 1
        unit_rate = (q.base_total_value or 0) / qty
        desc = f"{q.product_description} ({q.make_brand})" if q.make_brand else (q.product_description or 'Item')
        table_rows_html += f"""
        <tr>
            <td style="text-align: center; border: 1px solid #94a3b8; padding: 5px;">0{idx}</td>
            <td style="border: 1px solid #94a3b8; padding: 5px; font-weight: bold;">{desc}</td>
            <td style="text-align: center; border: 1px solid #94a3b8; padding: 5px;">{qty} Nos</td>
            <td style="text-align: right; border: 1px solid #94a3b8; padding: 5px;">{unit_rate:,.2f}</td>
            <td style="text-align: right; border: 1px solid #94a3b8; padding: 5px; font-weight: bold;">{q.base_total_value:,.2f}</td>
        </tr>
        """

    if is_subscription:
        terms_html = f"""
        <p><b>1. PRICE:</b> The cost of Subscription with GST as shown above is Rs. {net_total:,.2f}/- ({amount_in_words}).</p>
        <p><b>2. VALIDITY / TENURE:</b> The subscription/license is valid for {getattr(primary_quote, 'contract_tenure_months', 12)} Months from the date of activation.</p>
        <p><b>3. UPTIME & SUPPORT:</b> Vendor guarantees standard SLA uptime and provides technical support during the tenure.</p>
        <p><b>4. TAXES & DUTIES:</b> Prevailing Taxes & Duties (i.e. GST) shall be as shown above.</p>
        <p><b>5. CORRESPONDENCE:</b> All the correspondence pertaining to this order is to be made to:<br/>M/s. Aarvi Encon Ltd.<br/>B-1/603, 6th Floor, Marathon Innova, Marathon Nextgen Complex, G.K. Marg Lower Parel (W), Mumbai -400013. Tel: 022-40499999</p>
        <p><b>6. REFERENCE:</b> Quotation Dated {contract_date_str}.</p>
        <p><b>7. BILLING:</b> Tax invoice to be submitted along with activation proof/license keys.</p>
        <p><b>8. DELIVERY / ACTIVATION:</b> Digital delivery/activation for: Contract Person: {site_contact}, Contact No.: {site_phone}. {project_name}.</p>
        <p><b>9. LEGAL COMPLIANCE:</b> Any disputes or differences arising between the Client and Vendor with respect to this Agreement and terms & conditions or any other matter connected with or incidental thereto, it should be exclusive under the arbitration and jurisdiction of the courts of Mumbai.</p>
        """
    else:
        terms_html = f"""
        <p><b>1. PRICE:</b> The cost of Purchase with GST as shown above is Rs. {net_total:,.2f}/- ({amount_in_words}). This is a fixed-price order and no escalation is applicable.</p>
        <p><b>2. QUALITY:</b> If the material supplied is not to the satisfaction of our engineer, then the same has to be replaced without any financial implications.</p>
        <p><b>3. LIQUIDITY DAMAGE: (NOT APPLICABLE)</b> If the supplier fails to deliver all the above-mentioned items within 1 week from the date of PO & Liquidity damages @ 0.5% of the order value per week, subject to a maximum of 5% of the order value will be applicable.</p>
        <p><b>4. TAXES & DUTIES:</b> Prevailing Taxes & Duties (i.e. GST) shall be as shown above.</p>
        <p><b>5. CORRESPONDENCE:</b> All the correspondence pertaining to this order is to be made to:<br/>M/s. Aarvi Encon Ltd.<br/>B-1/603, 6th Floor, Marathon Innova, Marathon Nextgen Complex, G.K. Marg Lower Parel (W), Mumbai -400013. Tel: 022-40499999</p>
        <p><b>6. REFERENCE:</b> Quotation Dated {contract_date_str}.</p>
        <p><b>7. BILLING:</b> Bill to be submitted in 2 sets. Original Bill to be submitted to Head Office Mumbai with copy of Bill to Site for Certification / Verification along with following documents: a) Tax invoice b) Delivery Challan c) P.O. Acceptance Copy.</p>
        <p><b>8. DELIVERY ADDRESS:</b> Contract Person: {site_contact}, Contact No.: {site_phone}. {project_name}. {delivery_address}</p>
        <p><b>9. LEGAL COMPLIANCE:</b> Any disputes or differences arising between the Client and Vendor with respect to this Purchase Order and terms & conditions or any other matter connected with or incidental thereto, it should be exclusive under the arbitration and jurisdiction of the courts of Mumbai.</p>
        """

    html_content = f"""
    <!DOCTYPE html>
    <html>
    <head>
        <style>
            @page {{ size: a4 portrait; margin: 15mm; }}
            body {{ font-family: Helvetica, sans-serif; font-size: 9.5pt; color: #1e293b; line-height: 1.4; }}
            .border-table {{ width: 100%; border-collapse: collapse; margin-top: 15px; }}
            .border-table th {{ background-color: #f1f5f9; border: 1px solid #94a3b8; padding: 5px; font-size: 8.5pt; text-align: left; }}
            .tc-section p {{ margin-bottom: 6px; }}
        </style>
    </head>
    <body>
        <table style="width: 100%; border-bottom: 2px solid #2c2a57; padding-bottom: 10px;">
            <tr>
                <td style="font-size: 16pt; font-weight: bold; color: #2c2a57;">AARVI ENCON LIMITED</td>
                <td style="text-align: right; font-size: 9pt;"><b>Ref:</b> AEL/{vendor_name[:6].upper()}-PO/2026-27/{po_number.split('-')[-1]}<br/><b>Date:</b> {get_ist_time().date().strftime('%d/%m/%Y')}</td>
            </tr>
        </table>
        
        <h2 style="text-align: center; font-size: 12pt; margin-top: 10px; background-color: #f1f5f9; padding: 5px; border: 1px solid #94a3b8;">{title_text}</h2>
        
        <table style="width: 100%; margin-top: 10px;">
            <tr>
                <td style="width: 100%; vertical-align: top;">
                    <b>M/s. {vendor_name}</b><br/>
                    {vendor_address}<br/>
                    Cell No.: {vendor_contact}<br/>
                    EMAIL:- {vendor_email}
                </td>
            </tr>
        </table>
        <p style="margin-top: 15px;"><b>Subject: {"Subscription Agreement" if is_subscription else "Purchase Order"} for {winning_quotes[0].product_description if winning_quotes else 'Materials'}.</b></p>
        <p>Dear Sir,<br/>With reference to Quotation Dated {contract_date_str}, and subsequent discussion, we are pleased to inform you that company has decided to place order for the supply of goods/services with your company.</p>
        <table class="border-table">
            <thead>
                <tr>
                    <th style="width: 8%; text-align: center;">Sr.No.</th>
                    <th style="width: 47%;">Description</th>
                    <th style="width: 15%; text-align: center;">QUANTITY</th>
                    <th style="width: 15%; text-align: right;">RATE UNIT</th>
                    <th style="width: 15%; text-align: right;">Total (Rs.)</th>
                </tr>
            </thead>
            <tbody>
                {table_rows_html}
                <tr>
                    <td colspan="4" style="text-align: right; font-weight: bold; border: 1px solid #94a3b8; padding: 5px;">Basic Total Value</td>
                    <td style="text-align: right; border: 1px solid #94a3b8; padding: 5px;">{base_total:,.2f}</td>
                </tr>
                <tr>
                    <td colspan="4" style="text-align: right; font-weight: bold; border: 1px solid #94a3b8; padding: 5px;">GST Adjustment</td>
                    <td style="text-align: right; border: 1px solid #94a3b8; padding: 5px;">{gst_adj:,.2f}</td>
                </tr>
                <tr>
                    <td colspan="4" style="text-align: right; font-weight: bold; border: 1px solid #94a3b8; padding: 5px; background-color: #f1f5f9;">Net Amount Payable</td>
                    <td style="text-align: right; font-weight: bold; border: 1px solid #94a3b8; padding: 5px; background-color: #f1f5f9;">{net_total:,.2f}</td>
                </tr>
                <tr>
                    <td colspan="5" style="text-align: center; font-style: italic; border: 1px solid #94a3b8; padding: 5px;">({amount_in_words})</td>
                </tr>
            </tbody>
        </table>
        <div class="tc-section" style="margin-top: 15px;">
            <p><b>a) TERMS OF PAYMENTS:</b> {payment_terms}</p>
            <p><b>b) DELIVERY:</b> Time is an essence of this Order. The material/service has to be delivered within {time_of_delivery} from the date of issue.</p>
            <p><b>c) PROJECT:</b> {project_name}</p>
            
            <p style="margin-top: 15px;"><b>Our GST Registration no.:</b> 27AAACA3640H1Z0 (Please Confirm the GST No. Before the Preparation of Invoices.)</p>
            <p><b>The placement of order is subject to the following Terms & Conditions:-</b></p>
            
            {terms_html}
            
            <p style="margin-top: 15px;">Please acknowledge of the duplicate of this Document as an acceptance of this Agreement.</p>
            <p>Thanking you,</p>
        </div>
        <table style="width: 100%; margin-top: 40px; page-break-inside: avoid;">
            <tr>
                <td style="width: 50%;">
                    Yours faithfully<br/>
                    <b>For M/s. AARVI ENCON LTD.</b><br/><br/><br/><br/>
                    <span style="border-top: 1px solid #000; padding-top: 5px;">AUTHORIZED SIGNATORY</span>
                </td>
                <td style="width: 50%; text-align: right;">
                    Signature & Seal of the Supplier<br/>
                    Accepted & Agreed of the above Said Terms and Conditions<br/><br/><br/><br/>
                    <span style="border-top: 1px solid #000; padding-top: 5px;">ACCEPTED BY SUPPLIER</span>
                </td>
            </tr>
        </table>
    </body>
    </html>
    """
    pdf_buffer = io.BytesIO()
    pisa.CreatePDF(html_content, dest=pdf_buffer)
    pdf_buffer.seek(0)
    return StreamingResponse(
        pdf_buffer,
        media_type="application/pdf",
        headers={"Content-Disposition": f"attachment; filename=Aarvi_PO_{po_number}.pdf"}
    )

# ===================================================================
# 🎯 2. DYNAMIC NATIVE WORD (.DOCX) GENERATOR ENDPOINT
# ===================================================================
@app.get("/api/purchase-orders/{po_number}/download-docx")
def download_word_purchase_order(po_number: str, db: Session = Depends(get_db)):
    po = db.query(models.PurchaseOrder).filter(models.PurchaseOrder.po_number == po_number).first()
    if not po: raise HTTPException(status_code=404, detail="Purchase Order not found.")
    
    ticket = db.query(models.MaterialTicket).filter(models.MaterialTicket.ticket_number == po.ticket_number).first()
    winning_quotes = db.query(models.Quotation).filter(models.Quotation.ticket_number == po.ticket_number, models.Quotation.is_selected == True).all()
    if not winning_quotes:
        winning_quotes = db.query(models.Quotation).filter(models.Quotation.ticket_number == po.ticket_number).all()
    primary_quote = winning_quotes[0] if winning_quotes else None
    
    vendor_name = getattr(primary_quote, 'vendor_name', None) or "N/A"
    vendor_address = getattr(primary_quote, 'vendor_address', None) or "Address Not Provided"
    vendor_contact = getattr(primary_quote, 'vendor_contact', None) or "N/A"
    vendor_email = getattr(primary_quote, 'vendor_email', None) or "N/A"
    payment_terms = getattr(primary_quote, 'payment_terms', None) or "100% Payment shall be paid after receipt of material at site."
    time_of_delivery = getattr(primary_quote, 'time_of_delivery', None) or "2-3 Days"
    site_contact = getattr(primary_quote, 'site_contact_person', None) or "Site Coordinator"
    site_phone = getattr(primary_quote, 'site_contact_phone', None) or "N/A"
    delivery_address = getattr(primary_quote, 'delivery_address', None) or "Address Pending"
    contract_date = getattr(primary_quote, 'contract_start_date', None)
    contract_date_str = contract_date.strftime('%d/%m/%Y') if contract_date else "Recently Submitted"
    project_name = ticket.project_name if ticket else "N/A"
    base_total = sum(float(q.base_total_value or 0) for q in winning_quotes)
    net_total = sum(float(q.net_amount_payable or q.total_amount or 0) for q in winning_quotes)
    gst_adj = net_total - base_total
    
    category = ticket.category if ticket else "GOODS"
    is_subscription = category == "SUBSCRIPTION"
    title_text = "IT & SOFTWARE SUBSCRIPTION AGREEMENT" if is_subscription else "PURCHASE ORDER"

    def number_to_words(num):
        if num == 0: return 'Zero'
        ones = ['', 'One ', 'Two ', 'Three ', 'Four ', 'Five ', 'Six ', 'Seven ', 'Eight ', 'Nine ', 'Ten ', 'Eleven ', 'Twelve ', 'Thirteen ', 'Fourteen ', 'Fifteen ', 'Sixteen ', 'Seventeen ', 'Eighteen ', 'Nineteen ']
        tens = ['', '', 'Twenty ', 'Thirty ', 'Forty ', 'Fifty ', 'Sixty ', 'Seventy ', 'Eighty ', 'Ninety ']
        def convert_less_thousand(n):
            s = ''
            if n >= 100: s += ones[int(n // 100)] + 'Hundred '; n %= 100
            if n >= 20: s += tens[int(n // 10)]; n %= 10
            if n > 0: s += ones[int(n)]
            return s
        str_val = ''
        crore = int(num // 10000000); num %= 10000000
        lakh = int(num // 100000); num %= 100000
        thousand = int(num // 1000); num %= 1000
        if crore > 0: str_val += convert_less_thousand(crore) + 'Crore '
        if lakh > 0: str_val += convert_less_thousand(lakh) + 'Lakh '
        if thousand > 0: str_val += convert_less_thousand(thousand) + 'Thousand '
        if num > 0: str_val += convert_less_thousand(num)
        return str_val.strip() + ' Only'
        
    amount_in_words = f"Rupees {number_to_words(int(round(net_total)))}"
    doc = Document()
    for section in doc.sections:
        section.top_margin = Inches(0.4)
        section.bottom_margin = Inches(0.4)
        section.left_margin = Inches(0.5)
        section.right_margin = Inches(0.5)
        
    letterhead_path = "assets/letter_head.jpg"
    if os.path.exists(letterhead_path):
        p_lh = doc.add_paragraph()
        p_lh.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p_lh.add_run().add_picture(letterhead_path, width=Inches(7.2))
        
    p_ref = doc.add_paragraph()
    p_ref.alignment = WD_ALIGN_PARAGRAPH.RIGHT
    run_ref = p_ref.add_run(f"Ref: AEL/{vendor_name[:6].upper()}-PO/2026-27/{po_number.split('-')[-1]}\nDate: {get_ist_time().date().strftime('%d/%m/%Y')}")
    run_ref.font.size = Pt(9)
    p_title = doc.add_paragraph()
    p_title.alignment = WD_ALIGN_PARAGRAPH.CENTER
    run_title = p_title.add_run(title_text)
    run_title.font.bold = True
    run_title.font.size = Pt(12)
    
    p_vendor = doc.add_paragraph()
    p_vendor.add_run(f"M/s. {vendor_name}\n").bold = True
    p_vendor.add_run(f"{vendor_address}\nCell No.: {vendor_contact} | EMAIL:- {vendor_email}\n").font.size = Pt(9)
    doc.add_paragraph(f"Subject: {'Subscription Agreement' if is_subscription else 'Purchase Order'} for {winning_quotes[0].product_description if winning_quotes else 'Materials'}").runs[0].font.bold = True
    doc.add_paragraph(f"Dear Sir,\nWith reference to Quotation Dated {contract_date_str}, and subsequent discussion, we are pleased to inform you that company has decided to place order for the supply of goods/services with your company.")
    
    table = doc.add_table(rows=1, cols=5)
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    table.style = 'Table Grid'
    table.autofit = False
    hdr_cells = table.rows[0].cells
    headers = ["Sr.", "Description", "Qty", "Rate", "Total (Rs.)"]
    widths = [Inches(0.5), Inches(3.2), Inches(0.8), Inches(1.0), Inches(1.2)]
    for i, h in enumerate(headers):
        hdr_cells[i].text = h
        hdr_cells[i].width = widths[i]
        hdr_cells[i].paragraphs[0].runs[0].font.bold = True
        hdr_cells[i].paragraphs[0].runs[0].font.size = Pt(9)
        
    for idx, q in enumerate(winning_quotes, start=1):
        row_cells = table.add_row().cells
        qty = q.quantity or 1
        unit_rate = (q.base_total_value or 0) / qty
        row_cells[0].text = f"0{idx}"
        row_cells[1].text = q.product_description or 'Item'
        row_cells[2].text = f"{qty} Nos"
        row_cells[3].text = f"{unit_rate:,.2f}"
        row_cells[4].text = f"{q.base_total_value:,.2f}"
        
    r1 = table.add_row().cells
    r1[3].text = "Basic Total Value"
    r1[4].text = f"{base_total:,.2f}"
    
    r2 = table.add_row().cells
    r2[3].text = "GST Adjustment"
    r2[4].text = f"{gst_adj:,.2f}"
    r3 = table.add_row().cells
    r3[3].text = "Net Amount Payable"
    r3[4].text = f"{net_total:,.2f}"
    r3[4].paragraphs[0].runs[0].font.bold = True
    doc.add_paragraph(f"({amount_in_words})").alignment = WD_ALIGN_PARAGRAPH.CENTER
    
    doc.add_paragraph().add_run(f"a) TERMS OF PAYMENTS: {payment_terms}").font.bold = True
    doc.add_paragraph().add_run(f"b) DELIVERY: Time is an essence of this Order. The material/service has to be delivered within {time_of_delivery} from the date of issue.").font.bold = True
    doc.add_paragraph().add_run(f"c) PROJECT: {project_name}").font.bold = True
    doc.add_paragraph("Our GST Registration no.: 27AAACA3640H1Z0 (Please Confirm the GST No. Before the Preparation of Invoices.)")
    doc.add_paragraph("The placement of order is subject to the following Terms & Conditions:-").runs[0].font.bold = True
    
    if is_subscription:
        terms = [
            f"1. PRICE: The cost of Subscription with GST as shown above is Rs. {net_total:,.2f}/-.",
            f"2. VALIDITY / TENURE: The subscription/license is valid for {getattr(primary_quote, 'contract_tenure_months', 12)} Months from the date of activation.",
            "3. UPTIME & SUPPORT: Vendor guarantees standard SLA uptime and provides technical support during the tenure.",
            "4. TAXES & DUTIES: Prevailing Taxes & Duties (i.e. GST) shall be as shown above.",
            "5. CORRESPONDENCE: All the correspondence pertaining to this order is to be made to: M/s. Aarvi Encon Ltd., B-1/603, 6th Floor, Marathon Innova, Marathon Nextgen Complex, G.K. Marg Lower Parel (W), Mumbai -400013. Tel: 022-40499999",
            f"6. REFERENCE: Quotation Dated {contract_date_str}.",
            "7. BILLING: Tax invoice to be submitted along with activation proof/license keys.",
            f"8. DELIVERY / ACTIVATION: Digital delivery/activation for: Contract Person: {site_contact}, Contact No.: {site_phone}. {project_name}.",
            "9. LEGAL COMPLIANCE: Any disputes or differences arising between the Client and Vendor with respect to this Agreement and terms & conditions or any other matter connected with or incidental thereto, it should be exclusive under the arbitration and jurisdiction of the courts of Mumbai."
        ]
    else:
        terms = [
            f"1. PRICE: The cost of Purchase with GST as shown above is Rs. {net_total:,.2f}/-. This is a fixed-price order and no escalation is applicable.",
            "2. QUALITY: If the material supplied is not to the satisfaction of our engineer, then the same has to be replaced without any financial implications.",
            "3. LIQUIDITY DAMAGE: (NOT APPLICABLE) If the supplier fails to deliver all the above-mentioned items within 1 week from the date of PO & Liquidity damages @ 0.5% of the order value per week, subject to a maximum of 5% of the order value will be applicable.",
            "4. TAXES & DUTIES: Prevailing Taxes & Duties (i.e. GST) shall be as shown above.",
            "5. CORRESPONDENCE: All the correspondence pertaining to this order is to be made to: M/s. Aarvi Encon Ltd., B-1/603, 6th Floor, Marathon Innova, Marathon Nextgen Complex, G.K. Marg Lower Parel (W), Mumbai -400013. Tel: 022-40499999",
            f"6. REFERENCE: Quotation Dated {contract_date_str}.",
            "7. BILLING: Bill to be submitted in 2 sets. Original Bill to be submitted to Head Office Mumbai with copy of Bill to Site for Certification / Verification along with following documents: a) Tax invoice b) Delivery Challan c) P.O. Acceptance Copy.",
            f"8. DELIVERY ADDRESS: Contract Person: {site_contact}, Contact No.: {site_phone}. {project_name}. {delivery_address}",
            "9. LEGAL COMPLIANCE: Any disputes or differences arising between the Client and Vendor with respect to this Purchase Order and terms & conditions or any other matter connected with or incidental thereto, it should be exclusive under the arbitration and jurisdiction of the courts of Mumbai."
        ]
        
    for term in terms:
        p = doc.add_paragraph(term)
        p.runs[0].font.size = Pt(9)
        
    doc.add_paragraph("Please acknowledge of the duplicate of this Document as an acceptance of this Agreement.\nThanking you,\nYours faithfully")
    sig_table = doc.add_table(rows=1, cols=2)
    sig_table.alignment = WD_TABLE_ALIGNMENT.CENTER
    c1, c2 = sig_table.rows[0].cells
    c1.text = "\n\nFor AARVI ENCON LIMITED\n_____________________\nAuthorized Signatory"
    c2.text = "\n\nAccepted By Vendor\n_____________________\nSignature & Seal"
    stream = io.BytesIO()
    doc.save(stream)
    stream.seek(0)
    return StreamingResponse(
        stream,
        media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        headers={"Content-Disposition": f"attachment; filename=Aarvi_PO_{po_number}.docx"}
    )

# -------------------------------------------------------------------
# 🚀 PHASE 2: MASTER PO LEDGER & PROFORMA INVOICE (PI) UPLOAD
# -------------------------------------------------------------------
@app.get("/api/purchase-orders/finalized", response_model=List[dict])
def get_finalized_purchase_orders(
    user_id: Optional[int] = None, 
    user_role: Optional[str] = None, 
    db: Session = Depends(get_db)
):
    query = db.query(
        models.PurchaseOrder, 
        models.MaterialTicket
    ).join(
        models.MaterialTicket, 
        models.PurchaseOrder.ticket_number == models.MaterialTicket.ticket_number
    ).filter(
        models.MaterialTicket.status.in_([
            "Approved", "PI Pending PM Approval", "PI Approved - Sent to Accounts",
            "Balance Pending PM Approval", "Balance Approved - Sent to Accounts",
            "Dispatched", "Partially Delivered", "Material Discrepancy Raised", 
            "Delivered - GRN Logged", "Partially Disbursed", "Closed / Completed"
        ])
    )
    
    if user_role == "Project Manager" and user_id:
        query = query.filter(models.MaterialTicket.assigned_project_manager_id == user_id)
    elif user_role == "Site Coordinator" and user_id:
        query = query.filter(models.MaterialTicket.coordinator_id == user_id)
        
    orders = query.order_by(models.PurchaseOrder.generated_at.desc()).all()
    
    response = []
    for po_obj, ticket_obj in orders:
        orig_meta = get_ticket_origin_meta(db, ticket_obj)
        winning_quotes = db.query(models.Quotation).filter(
            models.Quotation.ticket_number == po_obj.ticket_number,
            models.Quotation.is_selected == True
        ).all()
        
        if not winning_quotes:
            winning_quotes = db.query(models.Quotation).filter(
                models.Quotation.ticket_number == po_obj.ticket_number
            ).all()
            
        primary_quote = winning_quotes[0] if winning_quotes else None
        primary_vendor = primary_quote.vendor_name if primary_quote else "N/A"
        
        grand_total = float(sum((q.total_amount or 0) for q in winning_quotes)) if winning_quotes else 0.0
        base_total = float(sum((q.base_total_value or 0) for q in winning_quotes)) if winning_quotes else 0.0
        gst_amount = grand_total - base_total
        payment_terms = (getattr(po_obj, 'invoice_duration', '') or getattr(primary_quote, 'payment_terms', '') or '100% Payment')
        contract_duration = getattr(primary_quote, 'time_of_delivery', 'N/A') if primary_quote else 'N/A'
        
        items = db.query(models.TicketItem).filter(models.TicketItem.ticket_number == po_obj.ticket_number).all()
        item_list = [{"desc": i.product_description, "qty": i.quantity, "is_reimbursable": getattr(i, 'is_reimbursable', False)} for i in items]
        purposes = list(set([i.purpose for i in items if getattr(i, 'purpose', None)]))
        aggregated_purpose = ", ".join(purposes) if purposes else "General Maintenance"
        
        pm_user = db.query(models.User).filter(models.User.id == ticket_obj.assigned_project_manager_id).first()
        project_manager = pm_user.name if pm_user else "Pending / N/A"
        pm_id = pm_user.id if pm_user else None
        
        sm_log = db.query(models.TicketHistory).filter(
            models.TicketHistory.ticket_number == po_obj.ticket_number,
            models.TicketHistory.action_taken == "Explicit Sign-Off Applied",
            models.TicketHistory.remarks.contains("Site Manager")
        ).order_by(models.TicketHistory.timestamp.desc()).first()
        site_manager = sm_log.user_name if sm_log else "Pending / N/A"
        ext_meta = get_po_extended_meta(db, po_obj.po_number)
        
        response.append({
            "po_number": po_obj.po_number,
            "arc_number": ext_meta.get("arc_number") or "",
            "ticket_number": po_obj.ticket_number,
            "coordinator_id": ticket_obj.coordinator_id,
            "origin_source": orig_meta["origin_source"],
            "created_by_name": orig_meta["created_by_name"],
            "generated_at": po_obj.generated_at.strftime('%d-%b-%Y %I:%M %p') if po_obj.generated_at else "N/A",
            "requisition_date": ticket_obj.created_at.strftime('%d-%b-%Y') if getattr(ticket_obj, 'created_at', None) else "N/A",
            "vendor_name": primary_vendor,
            "vendor_address": getattr(primary_quote, 'vendor_address', 'N/A') if primary_quote else 'N/A',
            "vendor_email": getattr(primary_quote, 'vendor_email', 'N/A') if primary_quote else 'N/A',
            "vendor_contact": getattr(primary_quote, 'vendor_contact', 'N/A') if primary_quote else 'N/A',
            "purpose": aggregated_purpose,
            "payment_terms": payment_terms,
            "advance_percentage": float(ext_meta.get("advance_percentage") or 0),
            "balance_due_days": int(ext_meta.get("balance_due_days") or 0),
            "balance_due_date": ext_meta.get("balance_due_date") or "",
            "balance_pm_status": ext_meta.get("balance_pm_status") or "NONE",
            "contract_duration": contract_duration,
            "base_total": base_total,
            "gst_amount": gst_amount,
            "grand_total": grand_total,
            "project_name": ticket_obj.project_name,
            "project_code": ticket_obj.project_code,
            "site_manager": site_manager,
            "project_manager": project_manager,
            "pm_id": pm_id,  
            "items": item_list,
            "category": ticket_obj.category,
            "status": ticket_obj.status,
            "po_pdf_url": getattr(po_obj, 'pdf_url', None),
            "signed_po_url": getattr(po_obj, 'signed_po_url', None),
            "invoice_no": getattr(po_obj, 'invoice_no', '') or '',
            "invoice_date": getattr(po_obj, 'invoice_date', '') or '',
            "invoice_remark": getattr(po_obj, 'invoice_remark', '') or '',
            "invoice_duration": getattr(po_obj, 'invoice_duration', '') or '',
            "proforma_invoice_url": getattr(po_obj, 'proforma_invoice_url', None),
            "pi_uploaded_by": ext_meta.get("pi_uploaded_by") or "",
            "pi_uploaded_role": ext_meta.get("pi_uploaded_role") or "",
            "tax_invoice_no": getattr(po_obj, 'tax_invoice_no', '') or '',
            "tax_invoice_date": getattr(po_obj, 'tax_invoice_date', '') or '',
            "tax_invoice_url": getattr(po_obj, 'tax_invoice_url', None),
            "tax_invoice_uploaded_by": ext_meta.get("tax_invoice_uploaded_by") or "",
            "tax_invoice_uploaded_role": ext_meta.get("tax_invoice_uploaded_role") or "",
            "utr_no": getattr(po_obj, 'utr_no', '') or '',
            "payment_date": getattr(po_obj, 'payment_date', '') or '',
            "payment_remark": getattr(po_obj, 'payment_remark', '') or '',
            "payment_advice_url": getattr(po_obj, 'payment_advice_url', None),
            "disbursed_amount": float(getattr(po_obj, 'disbursed_amount', 0) or 0),
            "gst_status": getattr(po_obj, 'gst_status', 'Pending') or 'Pending',
            "gst_clearance_date": getattr(po_obj, 'gst_clearance_date', 'N/A') or 'N/A',
            "gst_verified_by": getattr(po_obj, 'gst_verified_by', 'N/A') or 'N/A',
            "is_recurring": getattr(primary_quote, 'is_recurring', False) if primary_quote else False,
            "security_deposit_amount": float(getattr(primary_quote, 'security_deposit_amount', 0) or 0),
            "monthly_rate": float(getattr(primary_quote, 'monthly_rate', getattr(primary_quote, 'unit_price', 0)) or 0),
            "contract_start_date": str(getattr(primary_quote, 'contract_start_date', '')) if primary_quote and getattr(primary_quote, 'contract_start_date', None) else '',
            "contract_end_date": str(getattr(primary_quote, 'contract_end_date', '')) if primary_quote and getattr(primary_quote, 'contract_end_date', None) else '',
            "billing_trigger_date": int(getattr(primary_quote, 'billing_trigger_date', 5) or 5)
        })
        
    return response
# =====================================================================
# 🎯 UPDATE #2B: MILESTONE DUE ALERTS (5-DAY POPUP) & PM BALANCE GATE
# =====================================================================
@app.get("/api/purchase-orders/milestone-due-alerts", response_model=List[dict])
def get_milestone_balance_due_alerts(db: Session = Depends(get_db)):
    today = get_ist_time().date()
    orders = db.query(models.PurchaseOrder, models.MaterialTicket).join(
        models.MaterialTicket,
        models.PurchaseOrder.ticket_number == models.MaterialTicket.ticket_number
    ).filter(
        models.MaterialTicket.status.notin_(["Closed / Completed", "Rejected", "Contract Terminated & Closed"])
    ).all()

    alerts = []
    for po_obj, ticket_obj in orders:
        winning_quotes = db.query(models.Quotation).filter(
            models.Quotation.ticket_number == po_obj.ticket_number,
            models.Quotation.is_selected == True
        ).all()
        if not winning_quotes:
            continue

        grand_total = float(sum((q.total_amount or 0) for q in winning_quotes))
        disbursed = float(getattr(po_obj, "disbursed_amount", 0) or 0)
        remaining = grand_total - disbursed
        if remaining <= 1.0:
            continue

        primary_q = winning_quotes[0]
        ext = get_po_extended_meta(db, po_obj.po_number)
        terms_text = getattr(po_obj, "invoice_duration", "") or getattr(primary_q, "payment_terms", "") or ""
        adv_pct, bal_days = extract_milestone_terms(
            terms_text,
            float(ext.get("advance_percentage") or 0),
            int(ext.get("balance_due_days") or 0)
        )

        if bal_days <= 0:
            continue
        if adv_pct > 0 and disbursed <= 0:
            continue

        due_dt = None
        if ext.get("balance_due_date"):
            try:
                due_dt = datetime.strptime(str(ext["balance_due_date"])[:10], "%Y-%m-%d").date()
            except Exception:
                due_dt = None

        if not due_dt:
            base_dt = None
            if po_obj.payment_date:
                for fmt in ("%Y-%m-%d", "%d-%m-%Y", "%d/%m/%Y"):
                    try:
                        base_dt = datetime.strptime(str(po_obj.payment_date).strip()[:10], fmt).date()
                        break
                    except Exception:
                        continue
            if not base_dt and po_obj.generated_at:
                base_dt = po_obj.generated_at.date()
            if base_dt:
                due_dt = base_dt + timedelta(days=bal_days)

        if not due_dt:
            continue

        days_left = (due_dt - today).days
        bal_pm_status = ext.get("balance_pm_status") or "NONE"
        if bal_pm_status == "APPROVED" or ticket_obj.status == "Balance Approved - Sent to Accounts":
            continue

        pm_user = db.query(models.User).filter(models.User.id == ticket_obj.assigned_project_manager_id).first()

        alerts.append({
            "po_number": po_obj.po_number,
            "ticket_number": ticket_obj.ticket_number,
            "project_code": ticket_obj.project_code,
            "project_name": ticket_obj.project_name,
            "project_manager": pm_user.name if pm_user else "",
            "vendor_name": primary_q.vendor_name,
            "payment_terms": terms_text or f"{adv_pct}% Advance & {100 - adv_pct}% within {bal_days} Days",
            "advance_pct": adv_pct,
            "remaining_pct": max(0.0, 100.0 - adv_pct),
            "balance_due_days": bal_days,
            "due_date": due_dt.strftime("%Y-%m-%d"),
            "days_left": days_left,
            "grand_total": grand_total,
            "disbursed_amount": disbursed,
            "remaining_balance": round(remaining, 2),
            "utr_no": po_obj.utr_no or "",
            "payment_date": po_obj.payment_date or "",
            "payment_advice_url": po_obj.payment_advice_url,
            "proforma_invoice_url": po_obj.proforma_invoice_url,
            "tax_invoice_url": po_obj.tax_invoice_url,
            "invoice_no": po_obj.invoice_no or "",
            "tax_invoice_no": po_obj.tax_invoice_no or "",
            "ticket_status": ticket_obj.status,
            "pm_approval_requested": bal_pm_status == "PENDING_PM" or ticket_obj.status == "Balance Pending PM Approval"
        })

    alerts.sort(key=lambda x: x["days_left"])
    return alerts

@app.post("/api/purchase-orders/{po_number}/request-balance-pm-approval")
async def request_milestone_balance_pm_approval(
    po_number: str,
    background_tasks: BackgroundTasks,
    user_name: str = Form("Purchase Executive"),
    invoice_no: str = Form(""),
    remarks: str = Form(""),
    file: Optional[UploadFile] = File(None),
    db: Session = Depends(get_db)
):
    po = db.query(models.PurchaseOrder).filter(models.PurchaseOrder.po_number == po_number).first()
    if not po:
        raise HTTPException(status_code=404, detail="Purchase Order not found.")

    ticket = db.query(models.MaterialTicket).filter(models.MaterialTicket.ticket_number == po.ticket_number).first()
    if not ticket:
        raise HTTPException(status_code=404, detail="Linked Material Ticket not found.")

    balance_doc_url = po.tax_invoice_url or po.proforma_invoice_url
    if file:
        ext = os.path.splitext(file.filename)[1].lower()
        if ext not in [".pdf", ".png", ".jpg", ".jpeg"]:
            raise HTTPException(status_code=400, detail="Only PDF and Image files are allowed.")
        timestamp = get_ist_time().strftime("%Y%m%d_%H%M%S")
        try:
            up = cloudinary.uploader.upload(
                file.file,
                public_id=f"BAL_INV_{po_number}_{timestamp}",
                folder="aarvi_tax_invoices",
                resource_type="auto"
            )
            balance_doc_url = up.get("secure_url")
            po.tax_invoice_url = balance_doc_url
        except Exception as e:
            logger.error(f"Balance invoice upload failed: {str(e)}")
            raise HTTPException(status_code=500, detail="Failed to upload balance invoice.")

    if invoice_no:
        po.tax_invoice_no = invoice_no

    ticket.status = "Balance Pending PM Approval"

    try:
        po_table = getattr(models.PurchaseOrder, "__tablename__", "purchase_orders")
        db.execute(
            text(
                f"UPDATE {po_table} SET balance_pm_status = 'PENDING_PM', "
                f"balance_invoice_url = :burl, balance_remarks = :brem WHERE po_number = :pno"
            ),
            {"burl": balance_doc_url, "brem": remarks, "pno": po_number}
        )
    except Exception:
        db.rollback()

    db.add(models.TicketHistory(
        ticket_number=ticket.ticket_number,
        user_name=user_name,
        action_taken="Milestone Balance Sent to PM",
        remarks=(
            f"Pending balance release requested for {po_number} (Prior Disbursed: ₹{float(po.disbursed_amount or 0):,.2f}, "
            f"UTR: {po.utr_no or 'N/A'}). Notes: {remarks or 'Routed with payment history & docs for PM approval.'}"
        )
    ))
    db.commit()

    pm = db.query(models.User).filter(models.User.id == ticket.assigned_project_manager_id).first()
    if pm and pm.email:
        background_tasks.add_task(
            send_workflow_email,
            recipient_email=pm.email,
            recipient_name=pm.name,
            subject=f"Action Required: Approve Pending Milestone Balance for {po_number}",
            ticket_number=ticket.ticket_number,
            project_name=ticket.project_name,
            status="Balance Pending PM Approval"
        )

    return {"message": f"Balance packet for {po_number} routed to Project Manager.", "status": ticket.status}

class UpdateBillingDatePayload(BaseModel):
    user_name: str
    billing_trigger_date: int

@app.put("/api/purchase-orders/{po_number}/billing-date")
def update_po_billing_date(po_number: str, payload: UpdateBillingDatePayload, db: Session = Depends(get_db)):
    po = db.query(models.PurchaseOrder).filter(models.PurchaseOrder.po_number == po_number).first()
    if not po: raise HTTPException(status_code=404, detail="Purchase Order not found.")
    
    winning_quote = db.query(models.Quotation).filter(
        models.Quotation.ticket_number == po.ticket_number, 
        models.Quotation.is_selected == True
    ).first()
    
    if not winning_quote: raise HTTPException(status_code=404, detail="Winning quotation not found.")
    
    old_date = getattr(winning_quote, 'billing_trigger_date', 5)
    winning_quote.billing_trigger_date = payload.billing_trigger_date
    
    db.add(models.TicketHistory(
        ticket_number=po.ticket_number,
        user_name=payload.user_name,
        action_taken="Billing Trigger Date Updated",
        remarks=f"Billing cycle shifted from the {old_date}th to the {payload.billing_trigger_date}th of the month."
    ))
    db.commit()
    return {"message": f"Billing date successfully updated to the {payload.billing_trigger_date}th."}

@app.put("/api/purchase-orders/{po_number}/invoice")
async def update_po_invoice_details(
    po_number: str,
    request: Request,
    invoice_no: str = Form(""),
    invoice_date: str = Form(""),
    invoice_remark: str = Form(""),
    invoice_duration: str = Form(""),
    file: Optional[UploadFile] = File(None),
    background_tasks: BackgroundTasks = BackgroundTasks(),
    db: Session = Depends(get_db)
):
    po = db.query(models.PurchaseOrder).filter(models.PurchaseOrder.po_number == po_number).first()
    if not po:
        raise HTTPException(status_code=404, detail="Purchase Order entity not found.")

    jwt_user = getattr(request.state, "user", {}) or {}
    uploader_name = jwt_user.get("name") or "Purchase Executive"
    uploader_role = jwt_user.get("role") or "Purchase Executive"

    po.invoice_no = invoice_no
    po.invoice_date = invoice_date
    po.invoice_remark = invoice_remark
    po.invoice_duration = invoice_duration
    adv_pct, bal_days = extract_milestone_terms(invoice_duration)
    if adv_pct > 0 or bal_days > 0:
        try:
            po_table = getattr(models.PurchaseOrder, "__tablename__", "purchase_orders")
            db.execute(
                text(f"UPDATE {po_table} SET advance_percentage = :adv, balance_due_days = :bday WHERE po_number = :pno"),
                {"adv": adv_pct, "bday": bal_days, "pno": po_number}
            )
            db.commit()
        except Exception:
            db.rollback()
    
    if file:
        ext = os.path.splitext(file.filename)[1].lower()
        if ext not in [".pdf", ".png", ".jpg", ".jpeg"]:
            raise HTTPException(status_code=400, detail="Only PDF and Image files are allowed.")
            
        timestamp = get_ist_time().strftime("%Y%m%d_%H%M%S")
        filename = f"PI_{po_number}_{timestamp}"
        
        try:
            upload_result = cloudinary.uploader.upload(
                file.file, 
                public_id=filename,
                folder="aarvi_invoices",
                resource_type="auto"
            )
            po.proforma_invoice_url = upload_result.get("secure_url")
        except Exception as e:
            logger.error(f"Cloudinary Upload Failed: {str(e)}")
            raise HTTPException(status_code=500, detail="Failed to upload document to cloud storage.")

        try:
            po_table = getattr(models.PurchaseOrder, "__tablename__", "purchase_orders")
            db.execute(
                text(
                    f"UPDATE {po_table} SET pi_uploaded_by = :uby, pi_uploaded_role = :urole "
                    f"WHERE po_number = :pno"
                ),
                {"uby": uploader_name, "urole": uploader_role, "pno": po_number}
            )
        except Exception:
            db.rollback()
        
        ticket = db.query(models.MaterialTicket).filter(models.MaterialTicket.ticket_number == po.ticket_number).first()
        if ticket:
            ticket.status = "PI Pending PM Approval"
            db.add(models.TicketHistory(
                ticket_number=ticket.ticket_number,
                user_name=uploader_name,
                action_taken="Proforma Invoice Uploaded",
                remarks=f"Vendor PI {invoice_no} uploaded by {uploader_name} ({uploader_role}) and routed to Project Manager for financial clearance."
            ))
            pm = db.query(models.User).filter(models.User.id == ticket.assigned_project_manager_id).first()
            if pm and pm.email:
                background_tasks.add_task(
                    send_workflow_email,
                    recipient_email=pm.email,
                    recipient_name=pm.name,
                    subject=f"Action Required: Proforma Invoice Uploaded for {ticket.ticket_number}",
                    ticket_number=ticket.ticket_number,
                    project_name=ticket.project_name,
                    status="PI Pending PM Approval"
                )
    
    db.commit()
    return {
        "message": "Invoice logging verified, stored in cloud, and saved successfully.",
        "pi_uploaded_by": uploader_name,
        "pi_uploaded_role": uploader_role
    }


@app.delete("/api/purchase-orders/{po_number}/invoice-file")
def delete_po_invoice_file(po_number: str, request: Request, db: Session = Depends(get_db)):
    jwt_role = (getattr(request.state, "user", {}) or {}).get("role", "")
    if jwt_role and jwt_role not in ["Purchase Executive", "Admin"]:
        raise HTTPException(status_code=403, detail="Only Purchase Executives can delete invoice attachments.")

    po = db.query(models.PurchaseOrder).filter(models.PurchaseOrder.po_number == po_number).first()
    if not po:
        raise HTTPException(status_code=404, detail="Purchase Order entity not found.")
    
    if po.proforma_invoice_url:
        try:
            url = po.proforma_invoice_url
            if "/upload/" in url:
                path_after_upload = url.split("/upload/")[1]
                parts = path_after_upload.split('/')
                if parts[0].startswith('v') and parts[0][1:].isdigit():
                    parts = parts[1:]
                full_path = "/".join(parts)
                public_id = os.path.splitext(full_path)[0]
                cloudinary.uploader.destroy(public_id, resource_type="image")
                cloudinary.uploader.destroy(public_id, resource_type="raw")
                cloudinary.uploader.destroy(full_path, resource_type="raw")
        except Exception as e:
            logger.error(f"Failed to delete Cloudinary file: {str(e)}")
        po.proforma_invoice_url = None
        
        ticket = db.query(models.MaterialTicket).filter(models.MaterialTicket.ticket_number == po.ticket_number).first()
        if ticket:
            db.add(models.TicketHistory(
                ticket_number=ticket.ticket_number,
                user_name="Purchase Executive",
                action_taken="Proforma Invoice Attachment Removed",
                remarks=f"Proforma invoice attachment deleted for PO {po_number}."
            ))
    db.commit()
    return {"message": "Attachment deleted successfully from Cloudinary and Database."}


@app.put("/api/purchase-orders/{po_number}/signed-po")
async def upload_signed_po_document(
    po_number: str,
    request: Request,
    file: UploadFile = File(...),
    db: Session = Depends(get_db)
):
    jwt_role = (getattr(request.state, "user", {}) or {}).get("role", "")
    if jwt_role and jwt_role not in ["Purchase Executive", "Admin"]:
        raise HTTPException(status_code=403, detail="Only Purchase Executives are permitted to upload Signed PO documents.")

    po = db.query(models.PurchaseOrder).filter(models.PurchaseOrder.po_number == po_number).first()
    if not po:
        raise HTTPException(status_code=404, detail="Purchase Order not found.")
        
    ext = os.path.splitext(file.filename)[1].lower()
    if ext not in [".pdf", ".png", ".jpg", ".jpeg", ".doc", ".docx"]:
        raise HTTPException(status_code=400, detail="Invalid file type.")
        
    timestamp = get_ist_time().strftime("%Y%m%d_%H%M%S")
    filename = f"SIGNED_PO_{po_number}_{timestamp}"
    
    try:
        upload_result = cloudinary.uploader.upload(
            file.file, 
            public_id=filename,
            folder="aarvi_signed_pos",
            resource_type="auto"
        )
        po.signed_po_url = upload_result.get("secure_url")
    except Exception as e:
        logger.error(f"Cloudinary Signed PO Upload Failed: {str(e)}")
        raise HTTPException(status_code=500, detail="Failed to upload Signed PO.")
        
    db.commit()
    return {"message": "Signed PO uploaded successfully.", "signed_po_url": po.signed_po_url}


@app.put("/api/purchase-orders/{po_number}/tax-invoice")
async def update_po_tax_invoice_details(
    po_number: str,
    request: Request,
    tax_invoice_no: str = Form(""),
    tax_invoice_date: str = Form(""),
    file: Optional[UploadFile] = File(None),
    db: Session = Depends(get_db)
):
    po = db.query(models.PurchaseOrder).filter(models.PurchaseOrder.po_number == po_number).first()
    if not po:
        raise HTTPException(status_code=404, detail="Purchase Order entity not found.")

    jwt_user = getattr(request.state, "user", {}) or {}
    uploader_name = jwt_user.get("name") or "Purchase Executive"
    uploader_role = jwt_user.get("role") or "Purchase Executive"
    
    po.tax_invoice_no = tax_invoice_no
    po.tax_invoice_date = tax_invoice_date
    
    if file:
        ext = os.path.splitext(file.filename)[1].lower()
        if ext not in [".pdf", ".png", ".jpg", ".jpeg"]:
            raise HTTPException(status_code=400, detail="Only PDF and Image files are allowed.")
            
        timestamp = get_ist_time().strftime("%Y%m%d_%H%M%S")
        filename = f"TAX_INV_{po_number}_{timestamp}"
        
        try:
            upload_result = cloudinary.uploader.upload(
                file.file, 
                public_id=filename,
                folder="aarvi_tax_invoices",
                resource_type="auto"
            )
            po.tax_invoice_url = upload_result.get("secure_url")
        except Exception as e:
            logger.error(f"Cloudinary Upload Failed: {str(e)}")
            raise HTTPException(status_code=500, detail="Failed to upload Tax Invoice to cloud storage.")

        try:
            po_table = getattr(models.PurchaseOrder, "__tablename__", "purchase_orders")
            db.execute(
                text(
                    f"UPDATE {po_table} SET tax_invoice_uploaded_by = :uby, tax_invoice_uploaded_role = :urole "
                    f"WHERE po_number = :pno"
                ),
                {"uby": uploader_name, "urole": uploader_role, "pno": po_number}
            )
        except Exception:
            db.rollback()
        
        ticket = db.query(models.MaterialTicket).filter(models.MaterialTicket.ticket_number == po.ticket_number).first()
        if ticket:
            db.add(models.TicketHistory(
                ticket_number=ticket.ticket_number,
                user_name=uploader_name,
                action_taken="Tax Invoice Uploaded",
                remarks=f"Final Tax Invoice {tax_invoice_no} uploaded by {uploader_name} ({uploader_role}) to cloud repository."
            ))
    
    db.commit()
    return {
        "message": "Tax Invoice details saved successfully.",
        "tax_invoice_url": po.tax_invoice_url,
        "tax_invoice_uploaded_by": uploader_name,
        "tax_invoice_uploaded_role": uploader_role
    }
# -------------------------------------------------------------------
# 🧾 GST PORTAL REFLECTION & CLEARANCE ENDPOINT
# -------------------------------------------------------------------
class MarkGstPaidPayload(BaseModel):
    user_name: str
    remarks: Optional[str] = "GST reflected on Government Portal (GSTR-2B verified)."

@app.put("/api/purchase-orders/{po_number}/mark-gst-paid")
def mark_po_gst_as_paid(
    po_number: str, 
    payload: MarkGstPaidPayload, 
    db: Session = Depends(get_db)
):
    po = db.query(models.PurchaseOrder).filter(models.PurchaseOrder.po_number == po_number).first()
    if not po:
        raise HTTPException(status_code=404, detail="Purchase Order not found.")
        
    po.gst_status = "Paid"
    po.gst_clearance_date = get_ist_time().strftime('%d-%b-%Y %I:%M %p')
    po.gst_verified_by = payload.user_name
    ticket = db.query(models.MaterialTicket).filter(models.MaterialTicket.ticket_number == po.ticket_number).first()
    
    log_msg = f"GST Portal Reflection Verified by {payload.user_name}. GST Status marked as PAID. Remarks: {payload.remarks}"
    
    winning_quotes = db.query(models.Quotation).filter(
        models.Quotation.ticket_number == po.ticket_number,
        models.Quotation.is_selected == True
    ).all()
    grand_total = float(sum((q.total_amount or 0) for q in winning_quotes)) if winning_quotes else 0.0
    disbursed = float(getattr(po, 'disbursed_amount', 0) or 0)
    
    is_fully_paid = (grand_total - disbursed) <= 1.0
    is_delivered = ticket and ticket.status in ["Delivered - GRN Logged", "Closed / Completed"]
    
    if is_fully_paid and is_delivered:
        ticket.status = "Closed / Completed"
        log_msg += " | All financial, delivery, and GST liabilities fulfilled. Order officially Closed / Completed."
        
    db.add(models.TicketHistory(
        ticket_number=po.ticket_number,
        user_name=payload.user_name,
        action_taken="GST Portal Verified & Released",
        remarks=log_msg
    ))
    
    db.commit()
    return {
        "po_number": po_number, 
        "gst_status": "Paid", 
        "ticket_status": ticket.status if ticket else "N/A",
        "message": "GST verified and marked as Paid."
    }

# -------------------------------------------------------------------
# 🏢 VENDOR MASTER DIRECTORY LAYER & DOCUMENT VAULT
# -------------------------------------------------------------------
class VendorCreatePayload(BaseModel):
    name: str
    address: Optional[str] = ""
    contact_number: Optional[str] = ""
    email: Optional[str] = ""

class VendorUpdatePayload(BaseModel):
    name: str
    address: Optional[str] = ""
    contact_number: Optional[str] = ""
    email: Optional[str] = ""
    gst_number: Optional[str] = ""
    pan_number: Optional[str] = ""
    bank_details: Optional[str] = ""

@app.post("/api/vendors", status_code=201)
def add_new_vendor(payload: VendorCreatePayload, db: Session = Depends(get_db)):
    existing_vendor = db.query(models.Vendor).filter(models.Vendor.name == payload.name).first()
    if existing_vendor:
        raise HTTPException(status_code=400, detail="A vendor with this exact company name already exists in the master directory.")
        
    new_vendor = models.Vendor(
        name=payload.name,
        address=payload.address,
        contact_number=payload.contact_number,
        email=payload.email,
        is_active=True
    )
    db.add(new_vendor)
    db.commit()
    return {"message": f"Vendor {payload.name} successfully added to Master Directory."}

@app.get("/api/vendors", response_model=List[dict])
def get_all_vendors(db: Session = Depends(get_db)):
    vendors = db.query(models.Vendor).filter(models.Vendor.is_active == True).order_by(models.Vendor.name.asc()).all()
    return [
        {
            "id": v.id, 
            "name": v.name, 
            "address": v.address, 
            "contact_number": v.contact_number, 
            "email": v.email,
            "gst_number": getattr(v, 'gst_number', ''),
            "pan_number": getattr(v, 'pan_number', ''),
            "bank_details": getattr(v, 'bank_details', ''),
            "aadhar_url": getattr(v, 'aadhar_url', None),
            "pan_url": getattr(v, 'pan_url', None),
            "reg_cert_url": getattr(v, 'reg_cert_url', None),
            "gst_cert_url": getattr(v, 'gst_cert_url', None),
            "electricity_bill_url": getattr(v, 'electricity_bill_url', None),
            "cancelled_cheque_url": getattr(v, 'cancelled_cheque_url', None),
            "iso_cert_url": getattr(v, 'iso_cert_url', None)
        } 
        for v in vendors
    ]    

@app.put("/api/vendors/{vendor_id}")
def update_vendor_profile(vendor_id: int, payload: VendorUpdatePayload, db: Session = Depends(get_db)):
    vendor = db.query(models.Vendor).filter(models.Vendor.id == vendor_id).first()
    if not vendor: 
        raise HTTPException(status_code=404, detail="Vendor not found")
        
    vendor.name = payload.name
    vendor.address = payload.address
    vendor.contact_number = payload.contact_number
    vendor.email = payload.email
    
    if hasattr(vendor, 'gst_number'): vendor.gst_number = payload.gst_number
    if hasattr(vendor, 'pan_number'): vendor.pan_number = payload.pan_number
    if hasattr(vendor, 'bank_details'): vendor.bank_details = payload.bank_details
    
    db.commit()
    return {"message": "Vendor profile updated successfully."}

@app.put("/api/vendors/{vendor_id}/documents")
async def upload_vendor_documents(
    vendor_id: int,
    aadhar_file: Optional[UploadFile] = File(None),
    pan_file: Optional[UploadFile] = File(None),
    reg_cert_file: Optional[UploadFile] = File(None),
    gst_cert_file: Optional[UploadFile] = File(None),
    electricity_bill_file: Optional[UploadFile] = File(None),
    cancelled_cheque_file: Optional[UploadFile] = File(None),
    iso_cert_file: Optional[UploadFile] = File(None),
    db: Session = Depends(get_db)
):
    vendor = db.query(models.Vendor).filter(models.Vendor.id == vendor_id).first()
    if not vendor: 
        raise HTTPException(status_code=404, detail="Vendor not found")

    def upload_to_cloud(file_obj, doc_name):
        if not file_obj: return None
        ext = os.path.splitext(file_obj.filename)[1].lower()
        if ext not in [".pdf", ".doc", ".docx", ".png", ".jpg", ".jpeg"]:
            raise HTTPException(status_code=400, detail=f"Invalid format for {doc_name}. Use PDF, Word, or Image.")
        
        timestamp = get_ist_time().strftime("%Y%m%d_%H%M%S")
        filename = f"VENDOR_{vendor_id}_{doc_name}_{timestamp}"
        try:
            res = cloudinary.uploader.upload(
                file_obj.file, 
                public_id=filename, 
                folder="aarvi_vendor_docs", 
                resource_type="auto"
            )
            return res.get("secure_url")
        except Exception as e:
            logger.error(f"Failed to upload {doc_name}: {str(e)}")
            return None
            
    if aadhar_file and hasattr(vendor, 'aadhar_url'): vendor.aadhar_url = upload_to_cloud(aadhar_file, "AADHAR")
    if pan_file and hasattr(vendor, 'pan_url'): vendor.pan_url = upload_to_cloud(pan_file, "PAN")
    if reg_cert_file and hasattr(vendor, 'reg_cert_url'): vendor.reg_cert_url = upload_to_cloud(reg_cert_file, "REG")
    if gst_cert_file and hasattr(vendor, 'gst_cert_url'): vendor.gst_cert_url = upload_to_cloud(gst_cert_file, "GST")
    if electricity_bill_file and hasattr(vendor, 'electricity_bill_url'): vendor.electricity_bill_url = upload_to_cloud(electricity_bill_file, "ELECTRICITY")
    if cancelled_cheque_file and hasattr(vendor, 'cancelled_cheque_url'): vendor.cancelled_cheque_url = upload_to_cloud(cancelled_cheque_file, "CHEQUE")
    if iso_cert_file and hasattr(vendor, 'iso_cert_url'): vendor.iso_cert_url = upload_to_cloud(iso_cert_file, "ISO")
    
    db.commit()
    return {"message": "Vendor documents securely uploaded and linked to profile."}

# -------------------------------------------------------------------
# 🔐 AUTHENTICATION & LOGIN LAYER
# -------------------------------------------------------------------
class LoginPayload(BaseModel):
    email: str
    password: str
    remember_me: Optional[bool] = False


@app.post("/api/auth/login")
def login_user(payload: LoginPayload, request: Request, db: Session = Depends(get_db)):
    client_ip = (request.headers.get("x-forwarded-for") or (request.client.host if request.client else "unknown")).split(",")[0].strip()
    clean_email = payload.email.strip().lower()
    attempt_key = f"{client_ip}|{clean_email}"
    now_ts = time.time()
    recent_attempts = [ts for ts in LOGIN_ATTEMPTS.get(attempt_key, []) if now_ts - ts < LOCKOUT_WINDOW_SECONDS]
    if len(recent_attempts) >= MAX_LOGIN_ATTEMPTS:
        raise HTTPException(
            status_code=429,
            detail="Too many failed login attempts. Account access from this IP is locked for 15 minutes."
        )
    user = db.query(models.User).filter(models.User.email.ilike(clean_email)).first()
    if not user or not verify_and_upgrade_password(db, user, payload.password):
        recent_attempts.append(now_ts)
        LOGIN_ATTEMPTS[attempt_key] = recent_attempts
        raise HTTPException(status_code=401, detail="Invalid email or password.")
        
    if getattr(user, 'is_active', True) == False:
        raise HTTPException(status_code=403, detail="This account has been disabled by IT.")
    LOGIN_ATTEMPTS.pop(attempt_key, None)
    token = create_access_token(user, bool(payload.remember_me))

    extra_profile = {}
    try:
        user_table = getattr(models.User, "__tablename__", "users")
        p_row = db.execute(
            text(f"SELECT phone, branch, profile_photo_url FROM {user_table} WHERE id = :uid"),
            {"uid": user.id}
        ).mappings().first()
        if p_row:
            extra_profile = dict(p_row)
    except Exception:
        db.rollback()
        
    return {
        "id": user.id,
        "name": user.name,
        "email": user.email,
        "role": user.role,
        "empcode": getattr(user, 'empcode', 'N/A'),
        "phone": extra_profile.get("phone") or "",
        "branch": extra_profile.get("branch") or "",
        "profile_photo_url": extra_profile.get("profile_photo_url") or "",
        "access_token": token
    }


@app.get("/api/users/{user_id}/profile")
def get_user_profile(user_id: int, db: Session = Depends(get_db)):
    user = db.query(models.User).filter(models.User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found.")

    user_table = getattr(models.User, "__tablename__", "users")
    extra = {}
    try:
        row = db.execute(
            text(f"SELECT phone, branch, profile_photo_url FROM {user_table} WHERE id = :uid"),
            {"uid": user_id}
        ).mappings().first()
        if row:
            extra = dict(row)
    except Exception:
        db.rollback()

    return {
        "id": user.id,
        "name": user.name,
        "empcode": getattr(user, "empcode", ""),
        "role": user.role,
        "email": getattr(user, "email", "") or "",
        "phone": extra.get("phone") or "",
        "branch": extra.get("branch") or "",
        "profile_photo_url": extra.get("profile_photo_url") or "",
    }


@app.put("/api/users/{user_id}/profile")
async def update_user_profile(
    user_id: int,
    request: Request,
    email: str = Form(""),
    phone: str = Form(""),
    branch: str = Form(""),
    file: Optional[UploadFile] = File(None),
    db: Session = Depends(get_db)
):
    jwt_user = getattr(request.state, "user", {}) or {}
    jwt_uid = jwt_user.get("sub") or jwt_user.get("id") or jwt_user.get("user_id")
    jwt_role = jwt_user.get("role") or ""

    if jwt_uid and int(jwt_uid) != int(user_id) and jwt_role != "Admin":
        raise HTTPException(status_code=403, detail="You can only edit your own profile.")

    user = db.query(models.User).filter(models.User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found.")

    clean_email = email.strip().lower()
    clean_phone = phone.strip()
    clean_branch = branch.strip()

    if clean_email and clean_email != (user.email or "").strip().lower():
        conflict = db.query(models.User).filter(
            models.User.email.ilike(clean_email),
            models.User.id != user_id
        ).first()
        if conflict:
            raise HTTPException(status_code=400, detail="This email address is already registered to another user.")
        user.email = clean_email
        db.commit()

    photo_url = None
    if file:
        ext = os.path.splitext(file.filename)[1].lower()
        if ext not in [".png", ".jpg", ".jpeg", ".webp"]:
            raise HTTPException(status_code=400, detail="Only PNG, JPG, JPEG, or WEBP images are allowed.")

        timestamp = get_ist_time().strftime("%Y%m%d_%H%M%S")
        public_id = f"PROFILE_{user_id}_{timestamp}"
        try:
            upload_res = cloudinary.uploader.upload(
                file.file,
                public_id=public_id,
                folder="aarvi_profiles",
                resource_type="image"
            )
            photo_url = upload_res.get("secure_url")
        except Exception as e:
            logger.error(f"Profile photo upload failed: {str(e)}")
            raise HTTPException(status_code=500, detail="Failed to upload profile photo to cloud storage.")

    user_table = getattr(models.User, "__tablename__", "users")
    try:
        if photo_url:
            db.execute(
                text(
                    f"UPDATE {user_table} "
                    f"SET phone = :ph, branch = :br, profile_photo_url = :purl "
                    f"WHERE id = :uid"
                ),
                {"ph": clean_phone, "br": clean_branch, "purl": photo_url, "uid": user_id}
            )
        else:
            db.execute(
                text(
                    f"UPDATE {user_table} "
                    f"SET phone = :ph, branch = :br "
                    f"WHERE id = :uid"
                ),
                {"ph": clean_phone, "br": clean_branch, "uid": user_id}
            )
        db.commit()
    except Exception as e:
        db.rollback()
        logger.error(f"Failed updating user profile fields: {str(e)}")
        raise HTTPException(status_code=500, detail="Failed to save profile details.")

    final_photo = photo_url
    if not final_photo:
        try:
            row = db.execute(
                text(f"SELECT profile_photo_url FROM {user_table} WHERE id = :uid"),
                {"uid": user_id}
            ).mappings().first()
            final_photo = (row or {}).get("profile_photo_url") or ""
        except Exception:
            db.rollback()
            final_photo = ""

    return {
        "message": "Profile updated successfully.",
        "user": {
            "id": user.id,
            "name": user.name,
            "empcode": getattr(user, "empcode", ""),
            "role": user.role,
            "email": user.email or clean_email,
            "phone": clean_phone,
            "branch": clean_branch,
            "profile_photo_url": final_photo,
        }
    }
# -------------------------------------------------------------------
# 🛡️ IT ADMIN & USER MANAGEMENT LAYER (BCRYPT HASHED)
# -------------------------------------------------------------------
class AdminCreateUserPayload(BaseModel):
    empcode: str
    name: str
    email: str
    password: str
    role: str


class AdminUserUpdatePayload(BaseModel):
    name: str
    empcode: str
    role: str
    password: Optional[str] = None  


@app.get("/api/admin/users")
def admin_get_all_users(db: Session = Depends(get_db)):
    users = db.query(models.User).order_by(models.User.role.asc(), models.User.name.asc()).all()
    return [{"id": u.id, "empcode": u.empcode, "name": u.name, "email": u.email, "role": u.role, "is_active": getattr(u, 'is_active', True)} for u in users]


@app.post("/api/admin/users", status_code=201)
def admin_create_user(payload: AdminCreateUserPayload, db: Session = Depends(get_db)):
    clean_email = payload.email.strip().lower()
    if db.query(models.User).filter(models.User.email.ilike(clean_email)).first():
        raise HTTPException(status_code=400, detail="Email already registered.")
    
    if db.query(models.User).filter(models.User.empcode == payload.empcode.strip()).first():
        raise HTTPException(status_code=400, detail=f"Employee Code {payload.empcode} is already in use!")
    
    new_user = models.User(
        empcode=payload.empcode.strip(),
        name=payload.name.strip(), 
        email=clean_email, 
        password_hash=hash_password_bcrypt(payload.password.strip()), 
        role=payload.role, 
        is_active=True
    )
    db.add(new_user)
    db.commit()
    return {"message": f"User {payload.name} created securely with encrypted credentials."}


@app.put("/api/admin/users/{email}")
def admin_update_user_profile(email: str, payload: AdminUserUpdatePayload, db: Session = Depends(get_db)):
    user = db.query(models.User).filter(models.User.email == email).first()
    if not user:
        raise HTTPException(status_code=404, detail="Target user not found.")
    
    if payload.empcode != user.empcode:
        if db.query(models.User).filter(models.User.empcode == payload.empcode).first():
            raise HTTPException(status_code=400, detail=f"Employee Code {payload.empcode} is already in use!")
            
    user.name = payload.name
    user.empcode = payload.empcode
    user.role = payload.role
    if payload.password and payload.password.strip():
        user.password_hash = hash_password_bcrypt(payload.password.strip())
    db.commit()
    return {"message": f"Profile for {user.name} successfully updated."}

@app.put("/api/admin/users/{email}/toggle-status")
def admin_toggle_user_status(email: str, db: Session = Depends(get_db)):
    user = db.query(models.User).filter(models.User.email == email).first()
    if not user: raise HTTPException(status_code=404, detail="User account not found.")
        
    if user.email == "admin@aarviencon.com":
        raise HTTPException(status_code=400, detail="Root System Admin account cannot be disabled.")
    user.is_active = not user.is_active
    db.commit()
    
    status_text = "Activated" if user.is_active else "Deactivated (Locked Out)"
    return {"message": f"Account {email} status changed to: {status_text}."}

@app.get("/api/users/{user_id}/notifications", response_model=List[dict])
def get_user_notifications(user_id: int, db: Session = Depends(get_db)):
    user = db.query(models.User).filter(models.User.id == user_id).first()
    if not user:
        return []
        
    notifications = []

    # 🎯 1. Prepend Persistent Unread Payment Completion Alerts (Update #4)
    try:
        persisted_rows = db.execute(
            text("""
                SELECT id, notif_type, message, link, created_at
                FROM system_notifications
                WHERE user_id = :uid AND is_read = FALSE
                ORDER BY id DESC
                LIMIT 20
            """),
            {"uid": user_id}
        ).mappings().all()

        for row in persisted_rows:
            ts_str = ""
            if row.get("created_at"):
                raw_dt = row["created_at"]
                ts_str = raw_dt.strftime("%d-%b %I:%M %p") if hasattr(raw_dt, "strftime") else str(raw_dt)[:16]

            notifications.append({
                "id": f"sys-notif-{row['id']}",
                "db_id": row["id"],
                "type": row.get("notif_type") or "payment",
                "message": row["message"],
                "link": row.get("link") or get_role_payment_link(user.role),
                "timestamp": ts_str
            })
    except Exception as e:
        db.rollback()
        logger.debug(f"Persistent notification lookup skipped: {str(e)}")
    
    # 🎯 2. Computed Workflow Action Items (Existing Logic Preserved)
    if user.role == "Site Coordinator":
        queried_tickets = db.query(models.MaterialTicket).filter(
            models.MaterialTicket.coordinator_id == user_id,
            models.MaterialTicket.status == "Awaiting Coordinator Sign-Off"
        ).all()
        for t in queried_tickets:
            notifications.append({
                "id": f"query-{t.ticket_number}",
                "type": "alert",
                "message": f"Ticket {t.ticket_number} has a pending query/counter-edit from management.",
                "link": "/dashboard/handshake"
            })
    elif user.role in ["Site Manager", "Project Manager"]:
        pending_vetting = db.query(models.MaterialTicket).filter(
            or_(
                (models.MaterialTicket.assigned_site_manager_id == user_id) & (models.MaterialTicket.status.in_(["Vetting Active", "Approved by Coordinator"])),
                (models.MaterialTicket.assigned_project_manager_id == user_id) & (models.MaterialTicket.status == "Pending PM Vetting")
            )
        ).all()
        for t in pending_vetting:
            notifications.append({
                "id": f"vetting-{t.ticket_number}",
                "type": "action",
                "message": f"New requisition {t.ticket_number} requires your technical vetting signature.",
                "link": "/dashboard/vetting"
            })

        if user.role == "Project Manager":
            pm_claims = db.query(models.ExpenseClaim).filter(
                models.ExpenseClaim.status == "Pending PM Approval"
            ).all()
            for c in pm_claims:
                meta = resolve_expense_metadata(db, c)
                if meta["assigned_pm_id"] is None or int(meta["assigned_pm_id"]) == int(user_id):
                    notifications.append({
                        "id": f"pm-exp-{c.claim_number}",
                        "type": "action",
                        "message": f"Site {meta['expense_type']} Expense {c.claim_number} ({c.project_code}) requires your approval.",
                        "link": "/dashboard/management"
                    })

            bal_tickets = db.query(models.MaterialTicket).filter(
                models.MaterialTicket.assigned_project_manager_id == user_id,
                models.MaterialTicket.status == "Balance Pending PM Approval"
            ).all()
            for bt in bal_tickets:
                notifications.append({
                    "id": f"pm-bal-{bt.ticket_number}",
                    "type": "alert",
                    "message": f"Milestone Balance Packet for {bt.ticket_number} ({bt.project_code}) awaits your payment clearance.",
                    "link": "/dashboard/management"
                })

    elif user.role == "Purchase Executive":
        pending_sourcing = db.query(models.MaterialTicket).filter(models.MaterialTicket.status == "Pending Sourcing").all()
        for t in pending_sourcing:
            notifications.append({
                "id": f"sourcing-{t.ticket_number}",
                "type": "info",
                "message": f"Requisition {t.ticket_number} ready in Sourcing Inbox — attach quotes or fulfill via ARC.",
                "link": "/dashboard/sourcing"
            })

        try:
            due_alerts = get_milestone_balance_due_alerts(db)
            for da in due_alerts:
                if int(da["days_left"]) <= 5 and not da["pm_approval_requested"]:
                    notifications.append({
                        "id": f"milestone-5d-{da['po_number']}",
                        "type": "critical",
                        "message": f"{da['po_number']} pending balance (₹{da['remaining_balance']:,.0f}) due in {da['days_left']} days — send to PM!",
                        "link": "/dashboard/sourcing"
                    })
        except Exception:
            pass

    elif user.role == "Director":
        pending_director = db.query(models.MaterialTicket).filter(models.MaterialTicket.status == "Pending Director").all()
        for t in pending_director:
            notifications.append({
                "id": f"director-{t.ticket_number}",
                "type": "critical",
                "message": f"High-Value Requisition {t.ticket_number} requires absolute executive board sign-off.",
                "link": "/dashboard/management"
            })

    return notifications


@app.put("/api/notifications/{notif_id}/read")
def mark_single_notification_read(notif_id: int, db: Session = Depends(get_db)):
    """Marks a single persistent bell notification as read when clicked or dismissed."""
    try:
        db.execute(
            text("UPDATE system_notifications SET is_read = TRUE WHERE id = :nid"),
            {"nid": notif_id}
        )
        db.commit()
    except Exception:
        db.rollback()
    return {"message": "Notification marked as read."}


@app.put("/api/users/{user_id}/notifications/read-all")
def mark_all_user_notifications_read(user_id: int, db: Session = Depends(get_db)):
    """Clears all persistent bell notifications for a user."""
    try:
        db.execute(
            text("UPDATE system_notifications SET is_read = TRUE WHERE user_id = :uid AND is_read = FALSE"),
            {"uid": user_id}
        )
        db.commit()
    except Exception:
        db.rollback()
    return {"message": "All notifications cleared."}
# -------------------------------------------------------------------
# 🎯 LIVE SIDEBAR COUNTS ENDPOINT
# -------------------------------------------------------------------
@app.get("/api/sidebar-counts", response_model=dict)
def get_sidebar_counts(user_id: int, role: str, db: Session = Depends(get_db)):
    counts = {
        "pending_sourcing": 0,
        "pending_signature": 0,
        "po_ledger_alerts": 0,
        "pending_approvals": 0,
        "pending_vetting": 0,
        "pending_disbursements": 0,
        "pending_employee_claims": 0,
        "coordinator_queries": 0,
        "pending_invoice_generation": 0, 
        "pending_client_recovery": 0,
        "pending_project_closures": 0
    }
    
    if role == "Site Coordinator":
        counts["coordinator_queries"] = db.query(models.MaterialTicket).filter(
            models.MaterialTicket.coordinator_id == user_id,
            models.MaterialTicket.status == "Awaiting Coordinator Sign-Off"
        ).count()
    
    if role in ["Site Manager", "Project Manager"]:
        counts["pending_vetting"] = db.query(models.MaterialTicket).filter(
            or_(
                (models.MaterialTicket.assigned_site_manager_id == user_id) & (models.MaterialTicket.status.in_(["Vetting Active", "Approved by Coordinator"])),
                (models.MaterialTicket.assigned_project_manager_id == user_id) & (models.MaterialTicket.status == "Pending PM Vetting"),
                (models.MaterialTicket.assigned_site_manager_id == None) & (models.MaterialTicket.status.in_(["Vetting Active", "Approved by Coordinator"]))
            )
        ).count()
    
    if role == "Purchase Executive":
        sourcing_cnt = db.query(models.MaterialTicket).filter(models.MaterialTicket.status == "Pending Sourcing").count()
        urgent_milestone_cnt = 0
        try:
            urgent_milestone_cnt = sum(
                1 for a in get_milestone_balance_due_alerts(db)
                if int(a["days_left"]) <= 5 and not a["pm_approval_requested"]
            )
        except Exception:
            urgent_milestone_cnt = 0
        counts["pending_sourcing"] = sourcing_cnt + urgent_milestone_cnt
        counts["pending_signature"] = db.query(models.MaterialTicket).filter(models.MaterialTicket.status == "Awaiting Digital Signature").count()
        counts["po_ledger_alerts"] = db.query(models.MaterialTicket).filter(models.MaterialTicket.status.in_(["Partially Delivered", "Material Discrepancy Raised"])).count()
    
    if role == "Director":
        counts["pending_approvals"] = db.query(models.MaterialTicket).filter(models.MaterialTicket.status == "Pending Director").count()
        counts["po_ledger_alerts"] = db.query(models.MaterialTicket).filter(models.MaterialTicket.status.in_(["Partially Delivered", "Material Discrepancy Raised"])).count()
        
    elif role == "Project Manager":
        commercial_pending = db.query(models.MaterialTicket).filter(
            or_(
                models.MaterialTicket.assigned_project_manager_id == user_id,
                models.MaterialTicket.assigned_project_manager_id == None
            ),
            models.MaterialTicket.status.in_([
                "Pending Project Manager",
                "PI Pending PM Approval",
                "Balance Pending PM Approval"
            ])
        ).count()
        pm_exp_pending = 0
        for c in db.query(models.ExpenseClaim).filter(models.ExpenseClaim.status == "Pending PM Approval").all():
            meta = resolve_expense_metadata(db, c)
            if meta["assigned_pm_id"] is None or int(meta["assigned_pm_id"]) == int(user_id):
                pm_exp_pending += 1
        counts["pending_approvals"] = commercial_pending + pm_exp_pending
        counts["po_ledger_alerts"] = db.query(models.MaterialTicket).filter(models.MaterialTicket.status.in_(["Partially Delivered", "Material Discrepancy Raised"])).count()
    
    if role in ["Accounts Executive", "Accounts", "Finance Manager"]:
        counts["pending_disbursements"] = db.query(models.MaterialTicket).filter(
            models.MaterialTicket.status.in_(["PI Approved - Sent to Accounts", "Balance Approved - Sent to Accounts"])
        ).count()
        counts["po_ledger_alerts"] = db.query(models.MaterialTicket).filter(models.MaterialTicket.status.in_(["Partially Delivered", "Material Discrepancy Raised"])).count()
        counts["pending_employee_claims"] = db.query(models.ExpenseClaim).filter(models.ExpenseClaim.status == "Pending Accounts").count()

    if role in ["Invoice Team", "Accounts Executive", "Accounts", "Finance Manager", "Purchase Executive", "Director", "Project Manager", "Admin"]:
        inv_claims = db.query(models.ExpenseClaim).filter(
            models.ExpenseClaim.status == "Paid to Employee",
            models.ExpenseClaim.is_billable_to_client == True
        ).all()
        rec_claims = db.query(models.ExpenseClaim).filter(
            models.ExpenseClaim.status == "Invoiced to Client",
            models.ExpenseClaim.is_billable_to_client == True,
            models.ExpenseClaim.is_recovered == False
        ).all()
        if role == "Project Manager":
            pm_projects = {
                r[0] for r in db.query(models.MaterialTicket.project_code).filter(
                    models.MaterialTicket.assigned_project_manager_id == user_id
                ).distinct().all() if r[0]
            }
            counts["pending_invoice_generation"] = sum(
                1 for c in inv_claims
                if resolve_expense_metadata(db, c)["assigned_pm_id"] == user_id or c.project_code in pm_projects
            )
            counts["pending_client_recovery"] = sum(
                1 for c in rec_claims
                if resolve_expense_metadata(db, c)["assigned_pm_id"] == user_id or c.project_code in pm_projects
            )
        else:
            counts["pending_invoice_generation"] = len(inv_claims)
            counts["pending_client_recovery"] = len(rec_claims)

    # 🎯 UPDATE #5: Pending Project Closure Action Counts per Role
    try:
        closure_rows = db.execute(
            text("SELECT project_code, status, assigned_pm_id FROM project_closures WHERE status != 'Active' AND status != 'PROJECT CLOSED'")
        ).mappings().all()
        if role == "Project Manager":
            pm_projects_upper = {
                str(r[0]).strip().upper()
                for r in db.query(models.MaterialTicket.project_code).filter(
                    models.MaterialTicket.assigned_project_manager_id == user_id
                ).distinct().all() if r[0]
            }
            counts["pending_project_closures"] = sum(
                1 for cr in closure_rows
                if cr["status"] == "Closure Requested - Pending PM"
                and (cr.get("assigned_pm_id") == user_id or str(cr["project_code"]).strip().upper() in pm_projects_upper or cr.get("assigned_pm_id") is None)
            )
        elif role in ["Accounts Executive", "Accounts", "Finance Manager"]:
            counts["pending_project_closures"] = sum(
                1 for cr in closure_rows if cr["status"] == "PM Cleared - Pending Final Closure"
            )
        elif role in ["Director", "Admin"]:
            counts["pending_project_closures"] = len(closure_rows)
        elif role in ["Site Coordinator", "Site Manager", "Purchase Executive"]:
            counts["pending_project_closures"] = len(closure_rows)
    except Exception:
        db.rollback()

    return counts

@app.get("/api/requisitions/{ticket_number}/po", response_model=dict)
def get_po_by_ticket(ticket_number: str, db: Session = Depends(get_db)):
    po = db.query(models.PurchaseOrder).filter(models.PurchaseOrder.ticket_number == ticket_number).first()
    if not po:
        return {}
    winning_quotes = db.query(models.Quotation).filter(
        models.Quotation.ticket_number == ticket_number,
        models.Quotation.is_selected == True
    ).all()
    grand_total = float(sum((q.total_amount or 0) for q in winning_quotes)) if winning_quotes else 0.0
    disbursed = float(getattr(po, "disbursed_amount", 0) or 0)
    ext = get_po_extended_meta(db, po.po_number)

    return {
        "po_number": po.po_number,
        "arc_number": ext.get("arc_number") or "",
        "ticket_number": po.ticket_number,
        "invoice_no": po.invoice_no or "",
        "invoice_date": po.invoice_date or "",
        "invoice_remark": po.invoice_remark or "",
        "invoice_duration": po.invoice_duration or (winning_quotes[0].payment_terms if winning_quotes else "") or "",
        "proforma_invoice_url": po.proforma_invoice_url or None,
        "tax_invoice_no": po.tax_invoice_no or "",
        "tax_invoice_date": po.tax_invoice_date or "",
        "tax_invoice_url": po.tax_invoice_url or ext.get("balance_invoice_url") or None,
        "signed_po_url": po.signed_po_url or None,
        "grand_total": grand_total,
        "disbursed_amount": disbursed,
        "remaining_balance": max(0.0, grand_total - disbursed),
        "utr_no": po.utr_no or "",
        "payment_date": po.payment_date or "",
        "payment_advice_url": po.payment_advice_url or None,
        "balance_due_date": ext.get("balance_due_date") or "",
        "balance_pm_status": ext.get("balance_pm_status") or "NONE",
        "pi_uploaded_by": ext.get("pi_uploaded_by") or "", "pi_uploaded_role": ext.get("pi_uploaded_role") or "", "tax_invoice_uploaded_by": ext.get("tax_invoice_uploaded_by") or "", "tax_invoice_uploaded_role": ext.get("tax_invoice_uploaded_role") or "",
        "balance_remarks": ext.get("balance_remarks") or ""
    }

class ApprovePIPayload(BaseModel):
    user_name: str
    remarks: Optional[str] = ""

@app.put("/api/requisitions/{ticket_number}/approve-pi")
def approve_proforma_invoice(
    ticket_number: str,
    payload: ApprovePIPayload,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db)
):
    ticket = db.query(models.MaterialTicket).filter(models.MaterialTicket.ticket_number == ticket_number).first()
    if not ticket:
        raise HTTPException(status_code=404, detail="Requisition not found.")

    po = db.query(models.PurchaseOrder).filter(models.PurchaseOrder.ticket_number == ticket_number).first()
    was_balance_gate = ticket.status == "Balance Pending PM Approval"

    if was_balance_gate:
        ticket.status = "Balance Approved - Sent to Accounts"
        action_label = "Milestone Balance Approved"
        default_note = "Pending milestone balance & payment history verified by PM. Unlocked in Accounts Desk for final payout."
        if po:
            try:
                po_table = getattr(models.PurchaseOrder, "__tablename__", "purchase_orders")
                db.execute(
                    text(f"UPDATE {po_table} SET balance_pm_status = 'APPROVED' WHERE po_number = :pno"),
                    {"pno": po.po_number}
                )
            except Exception:
                db.rollback()
    else:
        ticket.status = "PI Approved - Sent to Accounts"
        action_label = "Proforma Invoice Approved"
        default_note = "Proforma Invoice verified and approved by PM. Routed to Accounts Desk for disbursement."
    
    db.add(models.TicketHistory(
        ticket_number=ticket_number,
        user_name=payload.user_name,
        action_taken=action_label,
        remarks=payload.remarks or default_note
    ))
    
    accounts_users = db.query(models.User).filter(
        models.User.role.in_(["Accounts Executive", "Accounts", "Finance Manager"]),
        models.User.is_active == True
    ).all()
    for acc in accounts_users:
        if acc.email:
            background_tasks.add_task(
                send_workflow_email,
                recipient_email=acc.email,
                recipient_name=acc.name,
                subject=f"Payment Action: {'Milestone Balance' if was_balance_gate else 'PI'} Approved for {ticket_number}",
                ticket_number=ticket_number,
                project_name=ticket.project_name,
                status=ticket.status
            )
    
    db.commit()
    return {"ticket_number": ticket_number, "status": ticket.status}

@app.put("/api/requisitions/{ticket_number}/approve-balance")
def approve_milestone_balance_alias(
    ticket_number: str,
    payload: ApprovePIPayload,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db)
):
    return approve_proforma_invoice(ticket_number, payload, background_tasks, db)

# -------------------------------------------------------------------
# 💳 PHASE 4: ACCOUNTS DESK & PAYMENT DISBURSEMENT ENDPOINTS
# -------------------------------------------------------------------
@app.get("/api/accounts/pending-disbursement", response_model=List[dict])
def get_pending_disbursement_pos(db: Session = Depends(get_db)):
    tickets = db.query(models.MaterialTicket).filter(
        models.MaterialTicket.status.in_([
            "PI Approved - Sent to Accounts",
            "Balance Approved - Sent to Accounts",
            "Balance Pending PM Approval",
            "Partially Disbursed", 
            "Dispatched", 
            "Partially Delivered", 
            "Material Discrepancy Raised", 
            "Delivered - GRN Logged"
        ])
    ).order_by(models.MaterialTicket.created_at.desc()).all()
    
    response = []
    for ticket_obj in tickets:
        orig_meta = get_ticket_origin_meta(db, ticket_obj)
        po_obj = db.query(models.PurchaseOrder).filter(
            models.PurchaseOrder.ticket_number == ticket_obj.ticket_number
        ).first()
        
        winning_quotes = db.query(models.Quotation).filter(
            models.Quotation.ticket_number == ticket_obj.ticket_number,
            models.Quotation.is_selected == True
        ).all()
        
        if not winning_quotes:
            winning_quotes = db.query(models.Quotation).filter(
                models.Quotation.ticket_number == ticket_obj.ticket_number
            ).all()
            
        grand_total = float(sum(q.total_amount or 0 for q in winning_quotes)) if winning_quotes else 0.0
        primary_quote = winning_quotes[0] if winning_quotes else None
        primary_vendor = primary_quote.vendor_name if primary_quote else "Pending Vendor Linking"
        
        already_disbursed = float(getattr(po_obj, 'disbursed_amount', 0) or 0) if po_obj else 0.0
        remaining_balance = grand_total - already_disbursed

        pm_user = db.query(models.User).filter(models.User.id == ticket_obj.assigned_project_manager_id).first()
        project_manager = pm_user.name if pm_user else ""

        po_num = po_obj.po_number if po_obj else f"PO-{ticket_obj.ticket_number.split('-')[-1]}"
        ext = get_po_extended_meta(db, po_num) if po_obj else {}
        terms_text = (getattr(po_obj, 'invoice_duration', '') if po_obj else '') or (getattr(primary_quote, 'payment_terms', '') if primary_quote else '') or '100% Payable'
        adv_pct, bal_days = extract_milestone_terms(
            terms_text,
            float(ext.get("advance_percentage") or 0),
            int(ext.get("balance_due_days") or 0)
        )
        is_recurring = getattr(primary_quote, 'is_recurring', False) if primary_quote else False
        bal_pm_status = ext.get("balance_pm_status") or "NONE"

        requires_pm_balance_gate = (
            not is_recurring
            and already_disbursed > 0
            and remaining_balance > 1.0
            and bal_days > 0
            and bal_pm_status != "APPROVED"
            and ticket_obj.status != "Balance Approved - Sent to Accounts"
        )
        
        response.append({
            "po_number": po_num,
            "arc_number": ext.get("arc_number") or "",
            "ticket_number": ticket_obj.ticket_number,
            "origin_source": orig_meta["origin_source"],
            "project_name": ticket_obj.project_name,
            "project_code": ticket_obj.project_code,
            "project_manager": project_manager,
            "pm_id": ticket_obj.assigned_project_manager_id,
            "vendor_name": primary_vendor,
            "vendor_email": getattr(primary_quote, 'vendor_email', 'N/A') if primary_quote else 'N/A',
            "vendor_contact": getattr(primary_quote, 'vendor_contact', 'N/A') if primary_quote else 'N/A',
            "grand_total": grand_total,
            "disbursed_amount": already_disbursed,
            "remaining_balance": float(max(0.0, remaining_balance)),
            "status": ticket_obj.status,
            "po_pdf_url": getattr(po_obj, 'pdf_url', None) if po_obj else None,
            "signed_po_url": getattr(po_obj, 'signed_po_url', None) if po_obj else None,
            "invoice_no": getattr(po_obj, 'invoice_no', '') or '' if po_obj else '',
            "invoice_date": getattr(po_obj, 'invoice_date', '') or '' if po_obj else '',
            "invoice_remark": getattr(po_obj, 'invoice_remark', '') or '' if po_obj else '',
            "payment_terms": terms_text,
            "advance_percentage": adv_pct,
            "balance_due_days": bal_days,
            "balance_due_date": ext.get("balance_due_date") or "",
            "balance_pm_status": bal_pm_status,
            "requires_pm_balance_gate": requires_pm_balance_gate,
            "proforma_invoice_url": getattr(po_obj, 'proforma_invoice_url', None) if po_obj else None,
            "tax_invoice_no": getattr(po_obj, 'tax_invoice_no', '') or '' if po_obj else '',
            "tax_invoice_date": getattr(po_obj, 'tax_invoice_date', '') or '' if po_obj else '',
            "tax_invoice_url": getattr(po_obj, 'tax_invoice_url', None) if po_obj else None,
            "utr_no": getattr(po_obj, 'utr_no', '') or '' if po_obj else '',
            "payment_date": getattr(po_obj, 'payment_date', '') or '' if po_obj else '',
            "payment_remark": getattr(po_obj, 'payment_remark', '') or '' if po_obj else '',
            "payment_advice_url": getattr(po_obj, 'payment_advice_url', None) if po_obj else None,
            "gst_status": getattr(po_obj, 'gst_status', 'Pending') or 'Pending',
            "is_recurring": is_recurring,
            "pi_uploaded_by": ext.get("pi_uploaded_by") or "", "pi_uploaded_role": ext.get("pi_uploaded_role") or "", "tax_invoice_uploaded_by": ext.get("tax_invoice_uploaded_by") or "", "tax_invoice_uploaded_role": ext.get("tax_invoice_uploaded_role") or "",
            "security_deposit_amount": float(getattr(primary_quote, 'security_deposit_amount', 0) or 0),
            "monthly_rate": float(getattr(primary_quote, 'monthly_rate', getattr(primary_quote, 'unit_price', 0)) or 0),
            "contract_start_date": str(getattr(primary_quote, 'contract_start_date', '')) if primary_quote and getattr(primary_quote, 'contract_start_date', None) else '',
            "contract_end_date": str(getattr(primary_quote, 'contract_end_date', '')) if primary_quote and getattr(primary_quote, 'contract_end_date', None) else '',
            "billing_trigger_date": int(getattr(primary_quote, 'billing_trigger_date', 5) or 5)
        })
        
    return response

@app.put("/api/purchase-orders/{po_number}/disbursement")
async def process_po_disbursement(
    po_number: str,
    background_tasks: BackgroundTasks,
    utr_no: str = Form(""),
    payment_date: str = Form(""),
    payment_remark: str = Form(""),
    disbursed_amount: float = Form(0.0),
    tds_amount: float = Form(0.0), 
    file: Optional[UploadFile] = File(None),
    db: Session = Depends(get_db)
):
    po = db.query(models.PurchaseOrder).filter(models.PurchaseOrder.po_number == po_number).first()
    if not po:
        raise HTTPException(status_code=404, detail="Purchase Order entity not found.")
    
    winning_quotes = db.query(models.Quotation).filter(
        models.Quotation.ticket_number == po.ticket_number,
        models.Quotation.is_selected == True
    ).all()
    primary_quote = winning_quotes[0] if winning_quotes else None
    vendor_name = primary_quote.vendor_name if primary_quote else "Vendor"
    is_recurring = getattr(primary_quote, "is_recurring", False) if primary_quote else False
    
    grand_total = float(sum((q.total_amount or 0) for q in winning_quotes)) if winning_quotes else 0.0
    previous_disbursed = float(getattr(po, 'disbursed_amount', 0) or 0)
    ext = get_po_extended_meta(db, po_number)
    terms_text = getattr(po, "invoice_duration", "") or (getattr(primary_quote, "payment_terms", "") if primary_quote else "")
    adv_pct, bal_days = extract_milestone_terms(
        terms_text,
        float(ext.get("advance_percentage") or 0),
        int(ext.get("balance_due_days") or 0)
    )

    ticket = db.query(models.MaterialTicket).filter(models.MaterialTicket.ticket_number == po.ticket_number).first()

    # Safety Guard: Block releasing the 2nd/final milestone balance on non-recurring split POs unless PM approved it
    if (
        not is_recurring
        and previous_disbursed > 0
        and bal_days > 0
        and (ext.get("balance_pm_status") or "NONE") != "APPROVED"
        and (not ticket or ticket.status != "Balance Approved - Sent to Accounts")
    ):
        raise HTTPException(
            status_code=400,
            detail="Project Manager approval is mandatory before releasing the remaining milestone balance."
        )
    
    bank_paid_now = float(disbursed_amount or 0.0)
    tds_now = float(tds_amount or 0.0)
    cleared_now = bank_paid_now + tds_now
    new_total_disbursed = previous_disbursed + cleared_now
    po.disbursed_amount = new_total_disbursed
    
    final_utr = utr_no.strip() if utr_no and utr_no.strip() else "DISBURSED-PENDING-UTR"
    exec_date_str = payment_date or get_ist_time().strftime('%Y-%m-%d')
    po.utr_no = final_utr
    po.payment_date = exec_date_str
    po.payment_remark = payment_remark
    
    if file:
        ext_f = os.path.splitext(file.filename)[1].lower()
        if ext_f not in [".pdf", ".png", ".jpg", ".jpeg"]:
            raise HTTPException(status_code=400, detail="Only PDF and Image files are allowed.")
            
        timestamp = get_ist_time().strftime("%Y%m%d_%H%M%S")
        filename = f"BANK_RECEIPT_{po_number}_{timestamp}"
        
        try:
            upload_result = cloudinary.uploader.upload(
                file.file, 
                public_id=filename,
                folder="aarvi_payment_advices",
                resource_type="auto"
            )
            po.payment_advice_url = upload_result.get("secure_url")
        except Exception as e:
            logger.error(f"Cloudinary Upload Failed: {str(e)}")
            raise HTTPException(status_code=500, detail="Failed to upload payment receipt to cloud storage.")
    
    remaining_balance = max(0.0, grand_total - new_total_disbursed)

    # Start the independent day counter for remaining milestone balance right when advance is paid
    if previous_disbursed == 0 and remaining_balance > 1.0 and bal_days > 0:
        try:
            start_dt = datetime.strptime(exec_date_str[:10], "%Y-%m-%d").date()
        except Exception:
            start_dt = get_ist_time().date()
        computed_due_str = (start_dt + timedelta(days=bal_days)).strftime("%Y-%m-%d")
        try:
            po_table = getattr(models.PurchaseOrder, "__tablename__", "purchase_orders")
            db.execute(
                text(
                    f"UPDATE {po_table} SET balance_due_date = :bdd, balance_pm_status = 'NONE', "
                    f"advance_percentage = :adv, balance_due_days = :bday WHERE po_number = :pno"
                ),
                {"bdd": computed_due_str, "adv": adv_pct, "bday": bal_days, "pno": po_number}
            )
        except Exception:
            db.rollback()
    elif remaining_balance <= 1.0:
        try:
            po_table = getattr(models.PurchaseOrder, "__tablename__", "purchase_orders")
            db.execute(
                text(f"UPDATE {po_table} SET balance_pm_status = 'CLEARED' WHERE po_number = :pno"),
                {"pno": po_number}
            )
        except Exception:
            db.rollback()

    if ticket:
        is_delivered = ticket.status in ["Delivered - GRN Logged", "Closed / Completed"]
        
        if remaining_balance > 1.0:
            ticket.status = "Delivered - GRN Logged" if is_delivered else "Partially Disbursed"
            log_msg = f"Partial Payment Ref {final_utr} logged (Bank Transfer: ₹{bank_paid_now:,.2f} | TDS Deducted: ₹{tds_now:,.2f}). Total Disbursed: ₹{new_total_disbursed:,.2f} / ₹{grand_total:,.2f}. Outstanding Balance: ₹{remaining_balance:,.2f}."
        else:
            ticket.status = "Closed / Completed" if is_delivered else "Dispatched"
            log_msg = f"Final Payment Ref {final_utr} logged (Bank Transfer: ₹{bank_paid_now:,.2f} | TDS Deducted: ₹{tds_now:,.2f}). Order 100% Financially Cleared (Total: ₹{new_total_disbursed:,.2f})."
            if is_delivered:
                log_msg += " Order is fully delivered and paid. Closed / Completed."
            else:
                log_msg += " Released for site dispatch."
            
        if po.payment_advice_url:
            log_msg += f" | Proof File: {po.payment_advice_url}"
            
        db.add(models.TicketHistory(
            ticket_number=ticket.ticket_number,
            user_name="Accounts Executive",
            action_taken=f"Disbursement Logged ({ticket.status})",
            remarks=log_msg
        ))
        db.commit()

        # =========================================================================
        # 🎯 UPDATE #4: SIMPLE, CLEAR EMAILS + BELL ALERTS TO ALL 4 STAKEHOLDERS
        # (Project Manager, Site Manager, Purchase Executive, Site Coordinator)
        # =========================================================================
        project_display = f"{ticket.project_code} — {ticket.project_name}"
        utr_readable = "UTR Pending" if final_utr == "DISBURSED-PENDING-UTR" else f"UTR: {final_utr}"

        if remaining_balance > 1.0:
            email_sentence = (
                f"Accounts has paid ₹{bank_paid_now:,.2f} (Advance / Partial Payment) to {vendor_name} "
                f"for Order {po_number} ({project_display}). Remaining balance to be paid later: ₹{remaining_balance:,.2f}."
            )
            bell_msg = (
                f"Payment Done: ₹{bank_paid_now:,.0f} paid to {vendor_name} for {po_number} "
                f"({ticket.project_code}). Pending balance: ₹{remaining_balance:,.0f}."
            )
            status_readable = f"Partial Payment Completed ({utr_readable})"
        else:
            email_sentence = (
                f"Accounts has paid ₹{bank_paid_now:,.2f} to {vendor_name} and 100% completed the payment "
                f"for Order {po_number} ({project_display}). No pending balance remains."
            )
            bell_msg = (
                f"100% Payment Completed: ₹{bank_paid_now:,.0f} paid to {vendor_name} for {po_number} "
                f"({ticket.project_code}). Fully cleared!"
            )
            status_readable = f"100% Paid in Full ({utr_readable})"

        # Collect PM + Site Manager + Purchase Executive(s) + Site Coordinator
        stakeholder_ids = [
            ticket.assigned_project_manager_id,
            ticket.assigned_site_manager_id,
            ticket.coordinator_id
        ]
        purchase_users = db.query(models.User).filter(
            models.User.role == "Purchase Executive",
            models.User.is_active == True
        ).all()
        stakeholder_ids.extend([pe.id for pe in purchase_users])

        # Fallback: if Site Manager wasn't stored on the ticket row, check audit history for Site Manager sign-off
        if not ticket.assigned_site_manager_id:
            sm_hist = db.query(models.TicketHistory).filter(
                models.TicketHistory.ticket_number == ticket.ticket_number,
                models.TicketHistory.remarks.contains("Site Manager")
            ).first()
            if sm_hist:
                sm_u = db.query(models.User).filter(models.User.name == sm_hist.user_name).first()
                if sm_u:
                    stakeholder_ids.append(sm_u.id)

        payment_info_card = {
            "reference_no": f"{po_number} (Ticket: {ticket.ticket_number})",
            "payee_name": vendor_name,
            "amount_paid": bank_paid_now,
            "tds_amount": tds_now,
            "remaining_balance": remaining_balance,
            "utr_no": final_utr,
            "payment_date": exec_date_str,
            "remarks": payment_remark or "",
            "receipt_url": po.payment_advice_url or ""
        }

        dispatch_payment_notifications(
            db=db,
            background_tasks=background_tasks,
            recipient_user_ids=stakeholder_ids,
            email_subject=f"Payment Completed for {po_number}",
            email_body_sentence=email_sentence,
            bell_message=bell_msg,
            ticket_or_claim_ref=po_number,
            project_display=project_display,
            status_display=status_readable,
            payment_details=payment_info_card
        )
    else:
        db.commit()

    return {
        "message": "Disbursement successfully logged and stakeholders notified.",
        "status": ticket.status if ticket else "Dispatched",
        "total_disbursed": new_total_disbursed,
        "remaining_balance": remaining_balance
    }
# -------------------------------------------------------------------
# 📦 PHASE 5: GRN & MATERIAL DISCREPANCY HANDLING ENDPOINT
# -------------------------------------------------------------------
@app.put("/api/requisitions/{ticket_number}/grn")
async def process_goods_receipt_note(
    ticket_number: str,
    background_tasks: BackgroundTasks,
    user_name: str = Form(...),
    receipt_type: str = Form("CLEAN"),
    discrepancy_category: str = Form(""),
    remarks: str = Form(""),
    extra_km: float = Form(0.0),            
    extra_km_rate: float = Form(0.0),       
    extra_fuel_charges: float = Form(0.0),  
    file: Optional[UploadFile] = File(None),
    db: Session = Depends(get_db)
):
    ticket = db.query(models.MaterialTicket).filter(models.MaterialTicket.ticket_number == ticket_number).first()
    if not ticket:
        raise HTTPException(status_code=404, detail="Requisition ticket not found.")
        
    grn_url = None
    if file:
        ext = os.path.splitext(file.filename)[1].lower()
        if ext not in [".pdf", ".doc", ".docx", ".png", ".jpg", ".jpeg"]:
            raise HTTPException(status_code=400, detail="Allowed file types: PDF, Word Doc, PNG, JPG.")
            
        timestamp = get_ist_time().strftime("%Y%m%d_%H%M%S")
        filename = f"GRN_{receipt_type}_{ticket_number}_{timestamp}"
        
        try:
            upload_result = cloudinary.uploader.upload(
                file.file, 
                public_id=filename,
                folder="aarvi_grn_documents",
                resource_type="auto"
            )
            grn_url = upload_result.get("secure_url")
        except Exception as e:
            logger.error(f"Cloudinary Upload Failed for GRN: {str(e)}")
            raise HTTPException(status_code=500, detail="Failed to upload GRN/Proof document to cloud storage.")
            
    has_extra_charges = float(extra_km or 0) > 0 or float(extra_fuel_charges or 0) > 0
    
    po = db.query(models.PurchaseOrder).filter(models.PurchaseOrder.ticket_number == ticket_number).first()
    winning_quotes = db.query(models.Quotation).filter(models.Quotation.ticket_number == ticket_number, models.Quotation.is_selected == True).all()
    grand_total = float(sum((q.total_amount or 0) for q in winning_quotes)) if winning_quotes else 0.0
    disbursed = float(getattr(po, 'disbursed_amount', 0) or 0) if po else 0.0
    is_fully_paid = (grand_total - disbursed) <= 1.0

    if receipt_type == "CLEAN":
        if has_extra_charges:
            ticket.status = "Extra Usage - Pending Purchase"
            action = "Variable Usage Logged - Pending Verification"
            detail_text = f"Monthly log submitted with Extra Charges (KM: {extra_km}, Fuel: ₹{extra_fuel_charges}) by {user_name}. Paused for Purchase Executive verification. Remarks: {remarks or 'None'}"
        else:
            if is_fully_paid:
                ticket.status = "Closed / Completed"
                action = "Material Delivered & Order Closed"
                detail_text = f"100% Goods verified at site by {user_name}. Order is fully paid and delivered. Closed/Completed."
            elif ticket.status in ["Balance Pending PM Approval", "Balance Approved - Sent to Accounts", "PI Pending PM Approval", "PI Approved - Sent to Accounts"]:
                action = "Material Delivered & Clean GRN Verified"
                detail_text = f"100% Goods verified at site by {user_name} while payment clearance ({ticket.status}) is in progress."
            else:
                ticket.status = "Delivered - GRN Logged"
                action = "Material Delivered & Clean GRN Verified"
                detail_text = f"100% Goods verified at site by {user_name}. Pending final accounts clearance."
            
    elif receipt_type == "PARTIAL":
        ticket.status = "Partially Delivered"
        action = "Partial Delivery Logged at Site"
        detail_text = f"Partial quantity received by {user_name}. Remarks: {remarks or 'None'}"
        
    else:
        ticket.status = "Material Discrepancy Raised"
        action = f"CRITICAL ALERT: Material Discrepancy ({discrepancy_category})"
        detail_text = f"Issue flagged by {user_name} [{discrepancy_category}]: {remarks or 'No remarks provided'}"
        
    if grn_url:
        detail_text += f" | Proof File: {grn_url}"
        
    db.add(models.TicketHistory(
        ticket_number=ticket.ticket_number,
        user_name=user_name,
        action_taken=action,
        remarks=detail_text
    ))
    
    if receipt_type in ["PARTIAL", "DISCREPANCY"]:
        pm = db.query(models.User).filter(models.User.id == ticket.assigned_project_manager_id).first()
        if pm and pm.email:
            background_tasks.add_task(
                send_workflow_email,
                recipient_email=pm.email,
                recipient_name=pm.name,
                subject=f"URGENT ALERT: {receipt_type} Delivery on {ticket_number}",
                ticket_number=ticket_number,
                project_name=ticket.project_name,
                status=ticket.status
            )
        
        purchase_execs = db.query(models.User).filter(models.User.role == "Purchase Executive", models.User.is_active == True).all()
        for pe in purchase_execs:
            if pe.email:
                background_tasks.add_task(
                    send_workflow_email,
                    recipient_email=pe.email,
                    recipient_name=pe.name,
                    subject=f"URGENT ALERT: {receipt_type} Delivery on {ticket_number}",
                    ticket_number=ticket_number,
                    project_name=ticket.project_name,
                    status=ticket.status
                )
    
    db.commit()
    return {"message": "Receipt status processed successfully.", "status": ticket.status, "grn_url": grn_url}

# -------------------------------------------------------------------
# 🚗 VARIABLE USAGE / EXTRA CHARGES APPROVAL PIPELINE
# -------------------------------------------------------------------
class UsageApprovalPayload(BaseModel):
    user_name: str
    user_role: str
    action: str  # "APPROVE", "ESCALATE", "REJECT"
    remarks: str

@app.put("/api/requisitions/{ticket_number}/usage-approval")
def approve_extra_usage(
    ticket_number: str, 
    payload: UsageApprovalPayload, 
    background_tasks: BackgroundTasks, 
    db: Session = Depends(get_db)
):
    ticket = db.query(models.MaterialTicket).filter(models.MaterialTicket.ticket_number == ticket_number).first()
    if not ticket: 
        raise HTTPException(status_code=404, detail="Ticket not found")
        
    if payload.action == "ESCALATE":
        ticket.status = "Extra Usage - Pending PM"
        action_taken = "Extra Charges Escalated to PM"
        log_remarks = f"Purchase Executive ({payload.user_name}) escalated extra usage charges to the Project Manager for review. Remarks: {payload.remarks}"
        
        pm = db.query(models.User).filter(models.User.id == ticket.assigned_project_manager_id).first()
        if pm and pm.email:
            background_tasks.add_task(send_workflow_email, pm.email, pm.name, f"Action Required: Approve Extra Usage for {ticket_number}", ticket_number, ticket.project_name, ticket.status)
            
    elif payload.action == "APPROVE":
        ticket.status = "Delivered - GRN Logged" 
        action_taken = "Extra Charges Approved"
        log_remarks = f"Extra usage charges verified and approved by {payload.user_role} ({payload.user_name}). Routed to Accounts for payout. Remarks: {payload.remarks}"
        
    elif payload.action == "REJECT":
        ticket.status = "Query Raised"
        action_taken = "Extra Charges Rejected"
        log_remarks = f"Extra usage charges rejected by {payload.user_role}. Returned to Coordinator. Remarks: {payload.remarks}"
        
    db.add(models.TicketHistory(
        ticket_number=ticket_number, 
        user_name=payload.user_name, 
        action_taken=action_taken, 
        remarks=log_remarks
    ))
    db.commit()
    return {"status": ticket.status, "message": "Variable usage review processed successfully."}

# -------------------------------------------------------------------
# ✂️ RECURRING CONTRACT EARLY CLOSURE / PO TRUNCATION
# -------------------------------------------------------------------
class TruncateContractPayload(BaseModel):
    user_name: str
    remarks: str
    actual_months_used: int
    deposit_adjusted_amount: float

@app.put("/api/purchase-orders/{po_number}/truncate")
def truncate_recurring_contract(
    po_number: str, 
    payload: TruncateContractPayload, 
    background_tasks: BackgroundTasks, 
    db: Session = Depends(get_db)
):
    po = db.query(models.PurchaseOrder).filter(models.PurchaseOrder.po_number == po_number).first()
    if not po:
        raise HTTPException(status_code=404, detail="Purchase Order not found.")
        
    ticket = db.query(models.MaterialTicket).filter(models.MaterialTicket.ticket_number == po.ticket_number).first()
    if not ticket:
        raise HTTPException(status_code=404, detail="Material Ticket not found.")
        
    winning_quotes = db.query(models.Quotation).filter(
        models.Quotation.ticket_number == po.ticket_number,
        models.Quotation.is_selected == True
    ).all()
    
    if not winning_quotes:
        raise HTTPException(status_code=400, detail="No winning bid found for this contract.")
        
    primary_quote = winning_quotes[0]
    
    if not getattr(primary_quote, 'is_recurring', False):
        raise HTTPException(status_code=400, detail="Cannot truncate a standard Goods PO. Use cancellation instead.")
        
    monthly_rate = float(primary_quote.monthly_rate or 0)
    old_cap = float(primary_quote.approved_spending_cap or primary_quote.total_amount or 0)
    
    new_cap = (monthly_rate * payload.actual_months_used) - payload.deposit_adjusted_amount
    unspent_funds_released = old_cap - new_cap
    
    primary_quote.approved_spending_cap = new_cap
    primary_quote.total_amount = new_cap
    primary_quote.contract_tenure_months = payload.actual_months_used
    
    ticket.status = "Contract Terminated & Closed"
    
    log_msg = (
        f"Early Contract Termination: Contract reduced to {payload.actual_months_used} months. "
        f"Deposit Adjusted: ₹{payload.deposit_adjusted_amount:,.2f}. "
        f"New Ceiling Cap: ₹{new_cap:,.2f} (Reduced from ₹{old_cap:,.2f}). "
        f"Unspent Funds Released to Project: ₹{unspent_funds_released:,.2f}. "
        f"Reason: {payload.remarks}"
    )
    
    db.add(models.TicketHistory(
        ticket_number=po.ticket_number,
        user_name=payload.user_name,
        action_taken="Contract Early Closure Executed",
        remarks=log_msg
    ))
    
    accounts_users = db.query(models.User).filter(models.User.role.in_(["Accounts Executive", "Accounts", "Finance Manager"]), models.User.is_active == True).all()
    for acc in accounts_users:
        if acc.email:
            background_tasks.add_task(
                send_workflow_email,
                recipient_email=acc.email,
                recipient_name=acc.name,
                subject=f"Financial Update: Contract Truncated & Closed ({po_number})",
                ticket_number=po.ticket_number,
                project_name=ticket.project_name,
                status="Contract Terminated & Closed"
            )
            
    db.commit()
    return {
        "po_number": po_number,
        "old_cap": old_cap,
        "new_cap": new_cap,
        "funds_released": unspent_funds_released,
        "status": ticket.status,
        "message": "Contract truncated successfully. Unspent funds released."
    }

# -------------------------------------------------------------------
# 🔄 PHASE 7: CONTRACT RENEWALS & EXPIRY ALERTS
# -------------------------------------------------------------------
@app.get("/api/purchase-orders/expiring", response_model=List[dict])
def get_expiring_contracts(db: Session = Depends(get_db)):
    today = get_ist_time().date()
    
    orders = db.query(models.PurchaseOrder, models.MaterialTicket, models.Quotation)\
        .join(models.MaterialTicket, models.PurchaseOrder.ticket_number == models.MaterialTicket.ticket_number)\
        .join(models.Quotation, models.Quotation.ticket_number == models.MaterialTicket.ticket_number)\
        .filter(
            models.Quotation.is_selected == True,
            models.Quotation.is_recurring == True,
            models.MaterialTicket.status.notin_(["Contract Terminated & Closed", "Rejected"])
        ).all()
        
    response = []
    for po_obj, ticket_obj, quote_obj in orders:
        if quote_obj.contract_end_date:
            days_left = (quote_obj.contract_end_date - today).days
            if 0 <= days_left <= 45:
                response.append({
                    "po_number": po_obj.po_number,
                    "ticket_number": po_obj.ticket_number,
                    "project_name": ticket_obj.project_name,
                    "vendor_name": quote_obj.vendor_name,
                    "category": ticket_obj.category,
                    "end_date": quote_obj.contract_end_date.strftime('%Y-%m-%d'),
                    "days_remaining": days_left,
                    "monthly_rate": float(quote_obj.monthly_rate or 0),
                    "current_cap": float(quote_obj.approved_spending_cap or quote_obj.total_amount or 0)
                })
                
    response.sort(key=lambda x: x["days_remaining"])
    return response

class RenewContractPayload(BaseModel):
    user_name: str
    user_role: str
    additional_months: int
    new_end_date: date
    remarks: str

@app.put("/api/purchase-orders/{po_number}/renew")
def renew_recurring_contract(
    po_number: str,
    payload: RenewContractPayload,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db)
):
    po = db.query(models.PurchaseOrder).filter(models.PurchaseOrder.po_number == po_number).first()
    if not po: 
        raise HTTPException(status_code=404, detail="PO not found.")
    
    ticket = db.query(models.MaterialTicket).filter(models.MaterialTicket.ticket_number == po.ticket_number).first()
    
    winning_quote = db.query(models.Quotation).filter(
        models.Quotation.ticket_number == po.ticket_number,
        models.Quotation.is_selected == True
    ).first()
    
    if not winning_quote or not getattr(winning_quote, 'is_recurring', False):
        raise HTTPException(status_code=400, detail="Only recurring contracts can be renewed.")
        
    monthly_rate = float(winning_quote.monthly_rate or 0)
    old_cap = float(winning_quote.approved_spending_cap or winning_quote.total_amount or 0)
    added_budget = monthly_rate * payload.additional_months
    new_cap = old_cap + added_budget
    
    winning_quote.contract_end_date = payload.new_end_date
    winning_quote.contract_tenure_months = (winning_quote.contract_tenure_months or 0) + payload.additional_months
    winning_quote.approved_spending_cap = new_cap
    winning_quote.total_amount = new_cap
    
    if ticket.status == "Contract Terminated & Closed":
        ticket.status = "Delivered - GRN Logged" 
        
    log_msg = (
        f"Contract Renewed & Extended by {payload.additional_months} months. "
        f"New Expiry Date: {payload.new_end_date.strftime('%d-%b-%Y')}. "
        f"Budget Cap increased by ₹{added_budget:,.2f}. New Total Cap: ₹{new_cap:,.2f}. "
        f"Remarks: {payload.remarks}"
    )
    
    db.add(models.TicketHistory(
        ticket_number=po.ticket_number,
        user_name=payload.user_name,
        action_taken="Contract Renewed & Extended",
        remarks=log_msg
    ))
    
    db.commit()
    return {"message": "Contract successfully renewed.", "new_cap": new_cap, "new_end_date": str(payload.new_end_date)}

# -------------------------------------------------------------------
# 📊 EXECUTIVE DIRECTOR ANALYTICS COMMAND CENTER
# -------------------------------------------------------------------
@app.get("/api/analytics/director-summary", response_model=dict)
def get_director_analytics_summary(db: Session = Depends(get_db)):
    closed_statuses = ["Delivered - GRN Logged", "Contract Terminated & Closed", "Rejected", "Closed / Completed"]
    
    active_count = db.query(models.MaterialTicket).filter(
        models.MaterialTicket.status.notin_(closed_statuses)
    ).count()
    pending_director_count = db.query(models.MaterialTicket).filter(
        models.MaterialTicket.status == "Pending Director"
    ).count()
    
    winning_data = db.query(models.Quotation, models.TicketItem, models.MaterialTicket)\
        .join(models.MaterialTicket, models.Quotation.ticket_number == models.MaterialTicket.ticket_number)\
        .join(models.TicketItem, (models.Quotation.ticket_number == models.TicketItem.ticket_number) & (models.Quotation.item_index == models.TicketItem.item_index))\
        .filter(models.Quotation.is_selected == True).all()
        
    total_spend = 0.0
    active_monthly_spend = 0.0
    reimbursable_spend = 0.0
    non_reimbursable_spend = 0.0
    category_spend = {"GOODS": 0.0, "VEHICLE": 0.0, "ACCOMMODATION": 0.0, "FOOD": 0.0, "SUBSCRIPTION": 0.0}
    pm_spend_map = {}
    project_spend_map = {}
    
    for quote, item, ticket in winning_data:
        amount = float(quote.net_amount_payable or quote.total_amount or quote.base_total_value or 0)
        total_spend += amount
        if getattr(item, 'is_reimbursable', False):
            reimbursable_spend += amount
        else:
            non_reimbursable_spend += amount
            
        is_recurring_ticket = getattr(quote, 'is_recurring', False) or (ticket.category in ["VEHICLE", "ACCOMMODATION", "SUBSCRIPTION"])
        inactive_lease_statuses = [
            "Pending Sourcing", "Pending PM Vetting", "Vetting Active", "Awaiting Coordinator Sign-Off",
            "Pending Project Manager", "Pending Director", "Rejected", "Contract Terminated & Closed", "Closed / Completed"
        ]
        
        if is_recurring_ticket and ticket.status not in inactive_lease_statuses:
            m_rate = float(quote.monthly_rate or quote.unit_price or 0)
            active_monthly_spend += m_rate
            
        cat_key = (ticket.category or "GOODS").upper()
        if cat_key not in category_spend:
            category_spend[cat_key] = 0.0
        category_spend[cat_key] += amount
            
        pm_user = db.query(models.User).filter(models.User.id == ticket.assigned_project_manager_id).first()
        pm_name = pm_user.name if pm_user else "Unassigned / Direct"
        if pm_name not in pm_spend_map:
            pm_spend_map[pm_name] = {"pm_name": pm_name, "total_spend": 0.0, "po_count": set()}
        pm_spend_map[pm_name]["total_spend"] += amount
        pm_spend_map[pm_name]["po_count"].add(ticket.ticket_number)
        
        p_code = ticket.project_code or "UNKNOWN"
        p_name = ticket.project_name or "Unclassified Site"
        if p_code not in project_spend_map:
            project_spend_map[p_code] = {
                "project_code": p_code,
                "project_name": p_name,
                "pm_name": pm_name,
                "category": ticket.category,
                "total_spend": 0.0,
                "ticket_count": set(),
                "category_breakdown": {}
            }
        project_spend_map[p_code]["total_spend"] += amount
        project_spend_map[p_code]["ticket_count"].add(ticket.ticket_number)
        
        project_spend_map[p_code]["category_breakdown"][cat_key] = (
            project_spend_map[p_code]["category_breakdown"].get(cat_key, 0.0) + amount
        )

    all_expense_claims = db.query(models.ExpenseClaim).filter(
        models.ExpenseClaim.status != "Rejected by PM"
    ).all()
    for claim in all_expense_claims:
        meta = resolve_expense_metadata(db, claim)
        claim_amt = float(claim.total_amount or 0.0)
        total_spend += claim_amt
        if claim.is_billable_to_client:
            reimbursable_spend += claim_amt
        else:
            non_reimbursable_spend += claim_amt

        raw_cat = (claim.expense_category or "OTHER").strip().upper()
        cat_key = (
            "FOOD" if "FOOD" in raw_cat
            else "VEHICLE" if ("TRANSPORT" in raw_cat or "TRAVEL" in raw_cat)
            else "ACCOMMODATION" if ("ACCOMMODATION" in raw_cat or "ROOM" in raw_cat or "GUEST" in raw_cat)
            else raw_cat
        )
        
        if cat_key not in category_spend:
            category_spend[cat_key] = 0.0
        category_spend[cat_key] += claim_amt

        p_code = claim.project_code or "UNKNOWN"
        p_name = meta["project_name"] or p_code
        claim_pm_name = meta["project_manager_name"] or "Direct Claim"

        if claim_pm_name != "Direct Claim":
            if claim_pm_name not in pm_spend_map:
                pm_spend_map[claim_pm_name] = {"pm_name": claim_pm_name, "total_spend": 0.0, "po_count": set()}
            pm_spend_map[claim_pm_name]["total_spend"] += claim_amt
            pm_spend_map[claim_pm_name]["po_count"].add(claim.claim_number)

        if p_code not in project_spend_map:
            project_spend_map[p_code] = {
                "project_code": p_code,
                "project_name": p_name,
                "pm_name": claim_pm_name,
                "category": cat_key,
                "total_spend": 0.0,
                "ticket_count": set(),
                "category_breakdown": {}
            }
        project_spend_map[p_code]["total_spend"] += claim_amt
        project_spend_map[p_code]["ticket_count"].add(claim.claim_number)
        project_spend_map[p_code]["category_breakdown"][cat_key] = (
            project_spend_map[p_code]["category_breakdown"].get(cat_key, 0.0) + claim_amt
        )
        
    pm_spend = [
        {"pm_name": pm, "total_spend": data["total_spend"], "orders_count": len(data["po_count"])}
        for pm, data in pm_spend_map.items()
    ]
    pm_spend.sort(key=lambda x: x["total_spend"], reverse=True)
    
    all_projects = [
        {
            "project_code": data["project_code"],
            "project_name": data["project_name"],
            "pm_name": data["pm_name"],
            "category": data["category"],
            "total_spend": data["total_spend"],
            "orders_count": len(data["ticket_count"]),
            "category_breakdown": data.get("category_breakdown", {})
        }
        for code, data in project_spend_map.items()
    ]
    all_projects.sort(key=lambda x: x["total_spend"], reverse=True)
    
    return {
        "active_procurements_count": active_count,
        "pending_director_action_count": pending_director_count,
        "total_spend": total_spend,
        "active_monthly_spend": active_monthly_spend,
        "reimbursable_spend": reimbursable_spend,
        "non_reimbursable_spend": non_reimbursable_spend,
        "reimbursable_percentage": round((reimbursable_spend / total_spend * 100), 1) if total_spend > 0 else 0,
        "non_reimbursable_percentage": round((non_reimbursable_spend / total_spend * 100), 1) if total_spend > 0 else 0,
        "category_spend": category_spend,
        "pm_spend": pm_spend,
        "all_projects": all_projects
    }

# =====================================================================
# 🎯 EMPLOYEE & VENDOR SITE EXPENSE + PM APPROVAL + RECOVERY
# =====================================================================
def serialize_expense_claim(db: Session, c):
    meta = resolve_expense_metadata(db, c)
    return {
        "id": c.id,
        "claim_number": c.claim_number,
        "expense_type": meta["expense_type"],
        "project_code": c.project_code,
        "project_name": meta["project_name"],
        "assigned_pm_id": meta["assigned_pm_id"],
        "project_manager_name": meta["project_manager_name"],
        "emp_code": c.emp_code,
        "emp_name": c.emp_name,
        "vendor_name": meta["vendor_name"],
        "vendor_invoice_no": meta["vendor_invoice_no"],
        "expense_category": c.expense_category,
        "total_amount": float(c.total_amount or 0),
        "remarks": meta["remarks"],
        "pm_remarks": meta["pm_remarks"],
        "receipt_url": c.receipt_url,
        "is_billable_to_client": bool(c.is_billable_to_client),
        "status": c.status,
        "neft_utr": getattr(c, "neft_utr", "") or "",
        "client_invoice_no": getattr(c, "client_invoice_no", "") or "",
        "is_recovered": bool(getattr(c, "is_recovered", False)),
        "created_at": c.created_at.strftime('%d-%b-%Y') if getattr(c, "created_at", None) else "N/A",
        "paid_date": c.paid_at.strftime('%d-%b-%Y') if getattr(c, "paid_at", None) else "",
        "invoiced_date": c.invoiced_at.strftime('%d-%b-%Y') if getattr(c, "invoiced_at", None) else "",
        "recovered_date": c.recovered_at.strftime('%d-%b-%Y') if getattr(c, "recovered_at", None) else ""
    }

@app.post("/api/expenses/submit", status_code=201)
async def submit_site_expense_claim(
    background_tasks: BackgroundTasks,
    project_code: str = Form(...),
    emp_code: str = Form(...),
    emp_name: str = Form(...),
    expense_category: str = Form(...),
    total_amount: float = Form(...),
    is_billable_to_client: str = Form("false"),
    expense_type: str = Form("Employee"),
    project_name: str = Form(""),
    assigned_pm_id: Optional[str] = Form(None),
    project_manager_name: str = Form(""),
    vendor_name: str = Form(""),
    vendor_invoice_no: str = Form(""),
    remarks: str = Form(""),
    submitted_by_id: Optional[str] = Form(None),
    submitted_by_name: str = Form(""),
    file: UploadFile = File(...),
    db: Session = Depends(get_db)
):
    # 🎯 UPDATE #5 HARD-STOP: Block new site expense claims on closed projects
    assert_project_is_open(db, project_code)

    claim_number = f"EXP-{get_ist_time().strftime('%Y%m')}-{random.randint(1000, 9999)}"
    
    ext = os.path.splitext(file.filename)[1].lower()
    if ext not in [".pdf", ".png", ".jpg", ".jpeg"]:
        raise HTTPException(status_code=400, detail="Only PDF and Image files are allowed for bills.")
        
    timestamp = get_ist_time().strftime("%Y%m%d_%H%M%S")
    filename = f"RECEIPT_{claim_number}_{timestamp}"
    
    try:
        upload_result = cloudinary.uploader.upload(
            file.file, 
            public_id=filename,
            folder="aarvi_expense_receipts",
            resource_type="auto"
        )
        receipt_url = upload_result.get("secure_url")
    except Exception as e:
        logger.error(f"Cloudinary Upload Failed: {str(e)}")
        raise HTTPException(status_code=500, detail="Failed to upload receipt to cloud storage.")
    is_billable = str(is_billable_to_client).lower() == 'true'
    pm_id_int = int(assigned_pm_id) if assigned_pm_id not in [None, "", "null"] else None
    sub_id_int = int(submitted_by_id) if submitted_by_id not in [None, "", "null"] else None
    if pm_id_int and not project_manager_name:
        pm_u = db.query(models.User).filter(models.User.id == pm_id_int).first()
        if pm_u:
            project_manager_name = pm_u.name
    initial_status = "Pending PM Approval"
    new_claim = models.ExpenseClaim(
        claim_number=claim_number,
        project_code=project_code.strip(),
        emp_code=emp_code,
        emp_name=emp_name,
        expense_category=expense_category,
        total_amount=total_amount,
        receipt_url=receipt_url,
        is_billable_to_client=is_billable,
        status=initial_status
    )
    optional_fields = {
        "expense_type": expense_type or "Employee",
        "project_name": project_name,
        "assigned_pm_id": pm_id_int,
        "project_manager_name": project_manager_name,
        "vendor_name": vendor_name,
        "vendor_invoice_no": vendor_invoice_no,
        "remarks": remarks,
        "submitted_by_id": sub_id_int,
        "submitted_by_name": submitted_by_name,
    }
    for attr_k, attr_v in optional_fields.items():
        if hasattr(new_claim, attr_k):
            setattr(new_claim, attr_k, attr_v)
    db.add(new_claim)
    db.commit()
    db.refresh(new_claim)
    try:
        table_name = getattr(models.ExpenseClaim, "__tablename__", "expense_claims")
        db.execute(
            text(
                f"UPDATE {table_name} SET "
                f"expense_type = :etype, project_name = :pname, assigned_pm_id = :pmid, "
                f"project_manager_name = :pmname, vendor_name = :vname, vendor_invoice_no = :vinv, "
                f"remarks = :rem, submitted_by_id = :subid, submitted_by_name = :subname "
                f"WHERE id = :cid"
            ),
            {
                "etype": expense_type or "Employee",
                "pname": project_name,
                "pmid": pm_id_int,
                "pmname": project_manager_name,
                "vname": vendor_name,
                "vinv": vendor_invoice_no,
                "rem": remarks,
                "subid": sub_id_int,
                "subname": submitted_by_name,
                "cid": new_claim.id,
            }
        )
        db.commit()
    except Exception as e:
        db.rollback()
        logger.warning(f"Optional expense column SQL update skipped: {str(e)}")
    if pm_id_int:
        pm_user = db.query(models.User).filter(models.User.id == pm_id_int).first()
        if pm_user and pm_user.email:
            background_tasks.add_task(
                send_workflow_email,
                recipient_email=pm_user.email,
                recipient_name=pm_user.name,
                subject=f"Action Required: Site {expense_type} Expense {claim_number} Pending PM Approval",
                ticket_number=claim_number,
                project_name=project_name or project_code,
                status="Pending PM Approval"
            )
    
    return {"message": "Expense claim submitted to Project Manager for approval.", "claim_number": claim_number}


@app.get("/api/expenses/pending-pm/{pm_id}", response_model=List[dict])
def get_pending_pm_expense_claims(pm_id: int, db: Session = Depends(get_db)):
    claims = db.query(models.ExpenseClaim).filter(
        models.ExpenseClaim.status == "Pending PM Approval"
    ).order_by(models.ExpenseClaim.created_at.desc()).all()

    pm_projects = {
        r[0] for r in db.query(models.MaterialTicket.project_code).filter(
            models.MaterialTicket.assigned_project_manager_id == pm_id
        ).distinct().all() if r[0]
    }

    result = []
    for c in claims:
        serialized = serialize_expense_claim(db, c)
        c_pm_id = serialized.get("assigned_pm_id")
        if c_pm_id is None:
            if not pm_projects or c.project_code in pm_projects:
                result.append(serialized)
        elif int(c_pm_id) == int(pm_id):
            result.append(serialized)

    return result

class PMExpenseActionPayload(BaseModel):
    action: str  # "Approve" or "Reject"
    pm_id: Optional[int] = None
    pm_name: Optional[str] = "Project Manager"
    pm_remarks: Optional[str] = ""
    is_billable_to_client: Optional[bool] = None

@app.put("/api/expenses/{claim_id}/pm-action")
def process_pm_expense_action(
    claim_id: int,
    payload: PMExpenseActionPayload,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db)
):
    claim = db.query(models.ExpenseClaim).filter(models.ExpenseClaim.id == claim_id).first()
    if not claim:
        raise HTTPException(status_code=404, detail="Expense claim not found.")

    if payload.is_billable_to_client is not None:
        claim.is_billable_to_client = payload.is_billable_to_client

    now_ist = get_ist_time()

    if payload.action == "Approve":
        claim.status = "Pending Accounts"
        msg = f"Claim {claim.claim_number} approved by PM and routed to Accounts Desk."
    elif payload.action == "Reject":
        claim.status = "Rejected by PM"
        msg = f"Claim {claim.claim_number} rejected by PM."
    else:
        raise HTTPException(status_code=400, detail="Invalid PM action. Must be 'Approve' or 'Reject'.")

    if hasattr(claim, "pm_remarks"):
        claim.pm_remarks = payload.pm_remarks
    if hasattr(claim, "pm_approved_at"):
        claim.pm_approved_at = now_ist
    if payload.pm_name and hasattr(claim, "project_manager_name"):
        claim.project_manager_name = payload.pm_name

    db.commit()

    try:
        table_name = getattr(models.ExpenseClaim, "__tablename__", "expense_claims")
        db.execute(
            text(
                f"UPDATE {table_name} SET pm_remarks = :pmrem, pm_approved_at = :pmat, "
                f"project_manager_name = COALESCE(NULLIF(:pmname, ''), project_manager_name) "
                f"WHERE id = :cid"
            ),
            {
                "pmrem": payload.pm_remarks or "",
                "pmat": now_ist,
                "pmname": payload.pm_name or "",
                "cid": claim.id
            }
        )
        db.commit()
    except Exception:
        db.rollback()

    meta = resolve_expense_metadata(db, claim)

    if payload.action == "Approve":
        accounts_users = db.query(models.User).filter(
            models.User.role.in_(["Accounts Executive", "Accounts", "Finance Manager"]),
            models.User.is_active == True
        ).all()
        for acc in accounts_users:
            if acc.email:
                background_tasks.add_task(
                    send_workflow_email,
                    recipient_email=acc.email,
                    recipient_name=acc.name,
                    subject=f"Disbursement Required: PM Approved Site Expense {claim.claim_number}",
                    ticket_number=claim.claim_number,
                    project_name=meta["project_name"] or claim.project_code,
                    status="Pending Accounts"
                )

    return {"message": msg, "status": claim.status}

@app.get("/api/expenses/pending-accounts", response_model=List[dict])
def get_pending_expense_claims(db: Session = Depends(get_db)):
    claims = db.query(models.ExpenseClaim).filter(
        models.ExpenseClaim.status == "Pending Accounts"
    ).order_by(models.ExpenseClaim.created_at.desc()).all()
    return [serialize_expense_claim(db, c) for c in claims]

class PayExpensePayload(BaseModel):
    neft_utr: Optional[str] = ""

@app.put("/api/expenses/{claim_id}/pay")
def mark_expense_as_paid(
    claim_id: int,
    payload: PayExpensePayload,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db)
):
    claim = db.query(models.ExpenseClaim).filter(models.ExpenseClaim.id == claim_id).first()
    if not claim:
        raise HTTPException(status_code=404, detail="Expense claim not found.")
        
    final_utr = payload.neft_utr.strip() if payload.neft_utr and payload.neft_utr.strip() else "DISBURSED-PENDING-UTR"
    now_ist = get_ist_time()
    claim.neft_utr = final_utr
    claim.status = "Paid to Employee"
    claim.paid_at = now_ist
    db.commit()

    # =========================================================================
    # 🎯 UPDATE #4: SIMPLE EMAIL + BELL ALERT FOR SITE EXPENSE PAYOUT
    # =========================================================================
    meta = resolve_expense_metadata(db, claim)
    is_vendor_exp = meta["expense_type"] == "Vendor"
    payee_display = meta["vendor_name"] if is_vendor_exp and meta["vendor_name"] else claim.emp_name
    p_name = meta["project_name"] or claim.project_code
    project_display = f"{claim.project_code} — {p_name}" if p_name != claim.project_code else claim.project_code
    paid_amt = float(claim.total_amount or 0.0)
    utr_readable = "UTR Pending" if final_utr == "DISBURSED-PENDING-UTR" else f"UTR: {final_utr}"

    email_sentence = (
        f"Accounts has paid ₹{paid_amt:,.2f} to {payee_display} ({claim.expense_category}) "
        f"for Site {meta['expense_type']} Claim {claim.claim_number} under Project {project_display}."
    )
    bell_msg = (
        f"Claim Paid: ₹{paid_amt:,.0f} disbursed to {payee_display} for {claim.claim_number} ({claim.project_code})."
    )

    # Gather PM + Submitter/Coordinator + Purchase + Site Manager (if linked on project)
    stakeholder_ids = []
    if meta.get("assigned_pm_id"):
        stakeholder_ids.append(meta["assigned_pm_id"])

    sub_id = getattr(claim, "submitted_by_id", None)
    if sub_id is None:
        try:
            exp_table = getattr(models.ExpenseClaim, "__tablename__", "expense_claims")
            s_row = db.execute(
                text(f"SELECT submitted_by_id FROM {exp_table} WHERE id = :cid"),
                {"cid": claim.id}
            ).mappings().first()
            if s_row and s_row.get("submitted_by_id"):
                sub_id = s_row["submitted_by_id"]
        except Exception:
            db.rollback()
    if sub_id:
        stakeholder_ids.append(sub_id)

    # Also find any Coordinator / Site Manager / PM linked to this project_code via MaterialTicket
    ref_ticket = db.query(models.MaterialTicket).filter(
        models.MaterialTicket.project_code == claim.project_code
    ).order_by(models.MaterialTicket.id.desc()).first()
    if ref_ticket:
        stakeholder_ids.extend([
            ref_ticket.assigned_project_manager_id,
            ref_ticket.assigned_site_manager_id,
            ref_ticket.coordinator_id
        ])

    # Include active Purchase Executives
    purchase_users = db.query(models.User).filter(
        models.User.role == "Purchase Executive",
        models.User.is_active == True
    ).all()
    stakeholder_ids.extend([pe.id for pe in purchase_users])

    payment_info_card = {
        "reference_no": f"{claim.claim_number} ({meta['expense_type']} Expense)",
        "payee_name": f"{payee_display} — {claim.expense_category}",
        "amount_paid": paid_amt,
        "tds_amount": 0.0,
        "remaining_balance": None,
        "utr_no": final_utr,
        "payment_date": now_ist.strftime("%Y-%m-%d"),
        "remarks": meta.get("remarks") or "",
        "receipt_url": claim.receipt_url or ""
    }

    dispatch_payment_notifications(
        db=db,
        background_tasks=background_tasks,
        recipient_user_ids=stakeholder_ids,
        email_subject=f"Expense Claim Paid: {claim.claim_number}",
        email_body_sentence=email_sentence,
        bell_message=bell_msg,
        ticket_or_claim_ref=claim.claim_number,
        project_display=project_display,
        status_display=f"Payment Completed ({utr_readable})",
        payment_details=payment_info_card
    )

    return {"message": f"Claim {claim.claim_number} successfully marked as Disbursed ({final_utr})."}

@app.get("/api/expenses/invoice-queue", response_model=dict)
def get_invoice_and_recovery_queues(
    user_id: Optional[int] = None,
    user_role: Optional[str] = None,
    db: Session = Depends(get_db)
):
    pending_invoicing = db.query(models.ExpenseClaim).filter(
        models.ExpenseClaim.status == "Paid to Employee",
        models.ExpenseClaim.is_billable_to_client == True
    ).order_by(models.ExpenseClaim.paid_at.desc()).all()
    
    pending_recovery = db.query(models.ExpenseClaim).filter(
        models.ExpenseClaim.status == "Invoiced to Client",
        models.ExpenseClaim.is_billable_to_client == True,
        models.ExpenseClaim.is_recovered == False
    ).order_by(models.ExpenseClaim.invoiced_at.desc()).all()

    pm_projects = set()
    if user_role == "Project Manager" and user_id:
        pm_projects = {
            r[0] for r in db.query(models.MaterialTicket.project_code).filter(
                models.MaterialTicket.assigned_project_manager_id == user_id
            ).distinct().all() if r[0]
        }

    def allow_for_user(serialized_claim):
        if user_role == "Project Manager" and user_id:
            return (
                serialized_claim.get("assigned_pm_id") == user_id
                or serialized_claim.get("project_code") in pm_projects
            )
        return True

    inv_list = [serialize_expense_claim(db, c) for c in pending_invoicing]
    rec_list = [serialize_expense_claim(db, c) for c in pending_recovery]

    return {
        "pending_invoicing": [sc for sc in inv_list if allow_for_user(sc)],
        "pending_recovery": [sc for sc in rec_list if allow_for_user(sc)]
    }

@app.get("/api/expenses/all", response_model=List[dict])
def get_all_expense_claims_for_ledger(
    user_id: Optional[int] = None,
    user_role: Optional[str] = None,
    db: Session = Depends(get_db)
):
    claims = db.query(models.ExpenseClaim).order_by(models.ExpenseClaim.created_at.desc()).all()
    pm_projects = set()
    coord_projects = set()
    sub_map = {}

    if user_role == "Project Manager" and user_id:
        pm_projects = {
            r[0] for r in db.query(models.MaterialTicket.project_code).filter(
                models.MaterialTicket.assigned_project_manager_id == user_id
            ).distinct().all() if r[0]
        }
    elif user_role == "Site Coordinator" and user_id:
        coord_projects = {
            r[0] for r in db.query(models.MaterialTicket.project_code).filter(
                models.MaterialTicket.coordinator_id == user_id
            ).distinct().all() if r[0]
        }
        try:
            exp_table = getattr(models.ExpenseClaim, "__tablename__", "expense_claims")
            rows = db.execute(text(f"SELECT id, submitted_by_id FROM {exp_table}")).mappings().all()
            sub_map = {r["id"]: r.get("submitted_by_id") for r in rows}
        except Exception:
            db.rollback()

    result = []
    for c in claims:
        sc = serialize_expense_claim(db, c)
        if user_role == "Project Manager" and user_id:
            if sc.get("assigned_pm_id") == user_id or sc.get("project_code") in pm_projects:
                result.append(sc)
        elif user_role == "Site Coordinator" and user_id:
            c_sub_id = getattr(c, "submitted_by_id", None) or sub_map.get(c.id)
            sc["submitted_by_id"] = c_sub_id
            if (c_sub_id and int(c_sub_id) == int(user_id)) or (sc.get("project_code") in coord_projects):
                result.append(sc)
        else:
            result.append(sc)
    return result

@app.get("/api/expenses/project-ledger", response_model=List[dict])
def get_project_ledger_alias(
    user_id: Optional[int] = None,
    user_role: Optional[str] = None,
    db: Session = Depends(get_db)
):
    return get_all_expense_claims_for_ledger(user_id=user_id, user_role=user_role, db=db)

class GenerateClientInvoicePayload(BaseModel):
    client_invoice_no: str

@app.put("/api/expenses/{claim_id}/invoice")
def generate_client_invoice_for_claim(claim_id: int, payload: GenerateClientInvoicePayload, db: Session = Depends(get_db)):
    claim = db.query(models.ExpenseClaim).filter(models.ExpenseClaim.id == claim_id).first()
    if not claim: raise HTTPException(status_code=404, detail="Claim not found.")
        
    claim.client_invoice_no = payload.client_invoice_no
    claim.status = "Invoiced to Client"
    claim.invoiced_at = get_ist_time()
    
    db.commit()
    return {"message": f"Claim updated. Awaiting client payment against Invoice {payload.client_invoice_no}."}

@app.put("/api/expenses/{claim_id}/recover")
def mark_client_funds_recovered(claim_id: int, db: Session = Depends(get_db)):
    claim = db.query(models.ExpenseClaim).filter(models.ExpenseClaim.id == claim_id).first()
    if not claim: raise HTTPException(status_code=404, detail="Claim not found.")
        
    claim.is_recovered = True
    claim.status = "Recovered"
    claim.recovered_at = get_ist_time()
    
    db.commit()
    return {"message": "Funds successfully recovered from client. Loop closed."}

# =====================================================================
# 🎯 UPDATE #5: PROJECTS 360° PORTFOLIO & 3-STEP CLOSURE ENGINE
# =====================================================================
class RequestProjectClosurePayload(BaseModel):
    user_id: Optional[int] = None
    user_name: str
    user_role: str
    origin_source: Optional[str] = "Site Initiated Closure"
    handover_date: Optional[str] = ""
    deposit_recovery_notes: Optional[str] = ""
    remarks: str


class PMClosureDecisionPayload(BaseModel):
    user_id: Optional[int] = None
    user_name: str
    user_role: Optional[str] = "Project Manager"
    action: str  # "APPROVE" or "REJECT"
    remarks: Optional[str] = ""


class FinalizeProjectClosurePayload(BaseModel):
    user_id: Optional[int] = None
    user_name: str
    user_role: str
    remarks: Optional[str] = ""


@app.get("/api/projects/portfolio-summary", response_model=List[dict])
def get_projects_portfolio_summary(
    user_id: Optional[int] = None,
    user_role: Optional[str] = None,
    db: Session = Depends(get_db)
):
    """
    Computes 360° financial & operational KPIs per project for ProjectDirectoryDesk.jsx:
    Total Spend, Disbursed, Pending Balance, Reimbursable Split, Security Deposits Held,
    Active Monthly Rent, Open Pre-Closure Audit Counts, and full PO / Claim / Lease drill-downs.
    """
    closure_map = get_project_closure_map(db)
    users_by_id = {u.id: u.name for u in db.query(models.User).all()}

    all_tickets = db.query(models.MaterialTicket).order_by(models.MaterialTicket.id.desc()).all()
    all_pos = {po.ticket_number: po for po in db.query(models.PurchaseOrder).all()}

    selected_quotes_by_ticket = {}
    for q in db.query(models.Quotation).filter(models.Quotation.is_selected == True).all():
        selected_quotes_by_ticket.setdefault(q.ticket_number, []).append(q)

    items_by_ticket = {}
    for it in db.query(models.TicketItem).all():
        items_by_ticket.setdefault(it.ticket_number, []).append(it)

    projects = {}

    def ensure_project_bucket(p_code_raw: str, p_name_raw: str = "", pm_id_val: Optional[int] = None):
        norm = (p_code_raw or "UNKNOWN").strip().upper()
        if norm not in projects:
            c_row = closure_map.get(norm, {})
            pm_name = users_by_id.get(pm_id_val, "") if pm_id_val else ""
            projects[norm] = {
                "project_code": (p_code_raw or "UNKNOWN").strip(),
                "project_name": (p_name_raw or c_row.get("project_name") or p_code_raw or "Unclassified Site").strip(),
                "pm_id": pm_id_val or c_row.get("assigned_pm_id"),
                "pm_name": pm_name,
                "closure_status": c_row.get("status") or "Active",
                "po_spend": 0.0,
                "claims_spend": 0.0,
                "total_spend": 0.0,
                "total_disbursed": 0.0,
                "pending_po_balance": 0.0,
                "pending_claims_balance": 0.0,
                "pending_balance": 0.0,
                "reimbursable_spend": 0.0,
                "company_cost_spend": 0.0,
                "unrecovered_client_amount": 0.0,
                "security_deposits_held": 0.0,
                "active_monthly_rent": 0.0,
                "active_leases_count": 0,
                "open_tickets_count": 0,
                "pending_claims_count": 0,
                "po_count": 0,
                "claims_count": 0,
                "stakeholder_ids": set(),
                "purchase_orders": [],
                "expense_claims": [],
                "leases": [],
                "closure_meta": {
                    "origin_source": c_row.get("origin_source") or "",
                    "requested_by_name": c_row.get("requested_by_name") or "",
                    "requested_by_role": c_row.get("requested_by_role") or "",
                    "handover_date": c_row.get("handover_date") or "",
                    "deposit_recovery_notes": c_row.get("deposit_recovery_notes") or "",
                    "request_remarks": c_row.get("request_remarks") or "",
                    "requested_at": c_row["requested_at"].strftime("%d-%b-%Y %I:%M %p") if c_row.get("requested_at") and hasattr(c_row["requested_at"], "strftime") else str(c_row.get("requested_at") or "")[:16],
                    "pm_approved_by": c_row.get("pm_approved_by") or "",
                    "pm_remarks": c_row.get("pm_remarks") or "",
                    "pm_approved_at": c_row["pm_approved_at"].strftime("%d-%b-%Y %I:%M %p") if c_row.get("pm_approved_at") and hasattr(c_row["pm_approved_at"], "strftime") else str(c_row.get("pm_approved_at") or "")[:16],
                    "finalized_by": c_row.get("finalized_by") or "",
                    "final_remarks": c_row.get("final_remarks") or "",
                    "finalized_at": c_row["finalized_at"].strftime("%d-%b-%Y %I:%M %p") if c_row.get("finalized_at") and hasattr(c_row["finalized_at"], "strftime") else str(c_row.get("finalized_at") or "")[:16],
                }
            }
        else:
            if p_name_raw and projects[norm]["project_name"] in ["Unclassified Site", projects[norm]["project_code"]]:
                projects[norm]["project_name"] = p_name_raw.strip()
            if pm_id_val and not projects[norm]["pm_id"]:
                projects[norm]["pm_id"] = pm_id_val
                projects[norm]["pm_name"] = users_by_id.get(pm_id_val, "")
        return projects[norm]

    inactive_lease_statuses = {
        "Pending Sourcing", "Pending PM Vetting", "Vetting Active", "Awaiting Coordinator Sign-Off",
        "Pending Project Manager", "Pending Director", "Rejected", "Contract Terminated & Closed", "Closed / Completed"
    }
    pre_po_statuses = {
        "Vetting Active", "Awaiting Coordinator Sign-Off", "Approved by Coordinator",
        "Pending PM Vetting", "Pending Sourcing", "Pending Project Manager",
        "Pending Director", "Query Raised", "Awaiting Digital Signature"
    }

    for t in all_tickets:
        if t.status == "Rejected":
            continue
        bucket = ensure_project_bucket(t.project_code, t.project_name, t.assigned_project_manager_id)
        for uid in (t.coordinator_id, t.assigned_site_manager_id, t.assigned_project_manager_id):
            if uid:
                bucket["stakeholder_ids"].add(uid)

        po = all_pos.get(t.ticket_number)
        w_quotes = selected_quotes_by_ticket.get(t.ticket_number, [])
        t_items = {it.item_index: it for it in items_by_ticket.get(t.ticket_number, [])}

        if not po and t.status in pre_po_statuses:
            bucket["open_tickets_count"] += 1

        if po or w_quotes:
            grand_total = float(sum(float(q.net_amount_payable or q.total_amount or 0) for q in w_quotes))
            disbursed = float(getattr(po, "disbursed_amount", 0) or 0) if po else 0.0
            pending_po = 0.0 if t.status == "Contract Terminated & Closed" and disbursed >= grand_total else max(0.0, grand_total - disbursed)

            bucket["po_spend"] += grand_total
            bucket["total_disbursed"] += disbursed
            bucket["pending_po_balance"] += pending_po
            if po:
                bucket["po_count"] += 1

            for q in w_quotes:
                q_amt = float(q.net_amount_payable or q.total_amount or 0)
                linked_item = t_items.get(q.item_index)
                if linked_item and getattr(linked_item, "is_reimbursable", False):
                    bucket["reimbursable_spend"] += q_amt
                else:
                    bucket["company_cost_spend"] += q_amt

            primary_q = w_quotes[0] if w_quotes else None
            v_name = primary_q.vendor_name if primary_q else "Pending Vendor"

            if po:
                bucket["purchase_orders"].append({
                    "po_number": po.po_number,
                    "ticket_number": t.ticket_number,
                    "category": t.category or "GOODS",
                    "vendor_name": v_name,
                    "grand_total": round(grand_total, 2),
                    "disbursed_amount": round(disbursed, 2),
                    "pending_amount": round(pending_po, 2),
                    "status": t.status
                })

            is_lease = (primary_q and getattr(primary_q, "is_recurring", False)) or (t.category in ["VEHICLE", "ACCOMMODATION", "SUBSCRIPTION"])
            if is_lease and primary_q:
                m_rate = float(primary_q.monthly_rate or primary_q.unit_price or 0)
                sec_dep = float(getattr(primary_q, "security_deposit_amount", 0) or 0)
                is_active_lease = (t.status not in inactive_lease_statuses) and (bucket["closure_status"] != "PROJECT CLOSED")
                if is_active_lease:
                    bucket["active_leases_count"] += 1
                    bucket["active_monthly_rent"] += m_rate
                    bucket["security_deposits_held"] += sec_dep
                bucket["leases"].append({
                    "po_number": po.po_number if po else "",
                    "ticket_number": t.ticket_number,
                    "category": t.category,
                    "vendor_name": v_name,
                    "monthly_rate": round(m_rate, 2),
                    "security_deposit": round(sec_dep, 2),
                    "billing_trigger_date": int(getattr(primary_q, "billing_trigger_date", 5) or 5),
                    "status": t.status
                })

    all_claims = db.query(models.ExpenseClaim).order_by(models.ExpenseClaim.id.desc()).all()
    for c in all_claims:
        if c.status == "Rejected by PM":
            continue
        meta = resolve_expense_metadata(db, c)
        bucket = ensure_project_bucket(c.project_code, meta["project_name"], meta["assigned_pm_id"])
        if meta.get("assigned_pm_id"):
            bucket["stakeholder_ids"].add(int(meta["assigned_pm_id"]))
        if not bucket["pm_name"] and meta.get("project_manager_name"):
            bucket["pm_name"] = meta["project_manager_name"]

        amt = float(c.total_amount or 0.0)
        bucket["claims_count"] += 1
        bucket["claims_spend"] += amt

        is_paid_claim = c.status in ["Paid to Employee", "Invoiced to Client", "Recovered"]
        if is_paid_claim:
            bucket["total_disbursed"] += amt
        else:
            bucket["pending_claims_balance"] += amt
            bucket["pending_claims_count"] += 1

        if c.is_billable_to_client:
            bucket["reimbursable_spend"] += amt
            if not getattr(c, "is_recovered", False):
                bucket["unrecovered_client_amount"] += amt
        else:
            bucket["company_cost_spend"] += amt

        payee = meta["vendor_name"] if meta["expense_type"] == "Vendor" and meta["vendor_name"] else c.emp_name
        bucket["expense_claims"].append({
            "claim_number": c.claim_number,
            "expense_type": meta["expense_type"],
            "payee_name": payee,
            "expense_category": c.expense_category,
            "is_billable_to_client": bool(c.is_billable_to_client),
            "total_amount": round(amt, 2),
            "status": c.status,
            "receipt_url": c.receipt_url or ""
        })

    # Also include any project row in project_closures even if zero tickets
    for norm_code, c_row in closure_map.items():
        if norm_code not in projects:
            ensure_project_bucket(c_row["project_code"], c_row.get("project_name") or "", c_row.get("assigned_pm_id"))

    result = []
    for norm, b in projects.items():
        # Role-based scoping for Site Coordinator / Site Manager / Project Manager
        if user_role in ["Site Coordinator", "Site Manager"] and user_id:
            if int(user_id) not in b["stakeholder_ids"]:
                continue
        elif user_role == "Project Manager" and user_id:
            if b["pm_id"] and int(b["pm_id"]) != int(user_id) and int(user_id) not in b["stakeholder_ids"]:
                continue

        b["total_spend"] = round(b["po_spend"] + b["claims_spend"], 2)
        b["total_disbursed"] = round(b["total_disbursed"], 2)
        b["pending_po_balance"] = round(b["pending_po_balance"], 2)
        b["pending_claims_balance"] = round(b["pending_claims_balance"], 2)
        b["pending_balance"] = round(b["pending_po_balance"] + b["pending_claims_balance"], 2)
        b["reimbursable_spend"] = round(b["reimbursable_spend"], 2)
        b["company_cost_spend"] = round(b["company_cost_spend"], 2)
        b["reimbursable_pct"] = round((b["reimbursable_spend"] / b["total_spend"]) * 100, 1) if b["total_spend"] > 0 else 0.0
        b.pop("stakeholder_ids", None)
        result.append(b)

    # Sort: In-Closure items first so action items stand out, then Active by spend, then Closed
    status_priority = {
        "Closure Requested - Pending PM": 0,
        "PM Cleared - Pending Final Closure": 1,
        "Active": 2,
        "PROJECT CLOSED": 3
    }
    result.sort(key=lambda x: (status_priority.get(x["closure_status"], 2), -x["total_spend"]))
    return result


@app.post("/api/projects/{project_code}/request-closure")
def request_project_closure_step1(
    project_code: str,
    payload: RequestProjectClosurePayload,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db)
):
    """Step 1: Site Coordinator, Site Manager, or Purchase Executive initiates project closure."""
    clean_code = project_code.strip()
    norm_code = clean_code.upper()
    closure_map = get_project_closure_map(db)
    existing = closure_map.get(norm_code)

    if existing and existing.get("status") == "PROJECT CLOSED":
        raise HTTPException(status_code=400, detail=f"Project {clean_code} is already permanently closed.")

    ref_ticket = db.query(models.MaterialTicket).filter(
        models.MaterialTicket.project_code.ilike(clean_code)
    ).order_by(models.MaterialTicket.id.desc()).first()

    p_name = ref_ticket.project_name if ref_ticket else (existing.get("project_name") if existing else clean_code)
    pm_id = ref_ticket.assigned_project_manager_id if ref_ticket else (existing.get("assigned_pm_id") if existing else None)

    if not pm_id:
        ref_claim = db.query(models.ExpenseClaim).filter(
            models.ExpenseClaim.project_code.ilike(clean_code)
        ).order_by(models.ExpenseClaim.id.desc()).first()
        if ref_claim:
            c_meta = resolve_expense_metadata(db, ref_claim)
            pm_id = c_meta.get("assigned_pm_id")
            p_name = p_name or c_meta.get("project_name") or clean_code

    now_ist = get_ist_time()
    new_status = "Closure Requested - Pending PM"
    origin_src = payload.origin_source or ("Purchase Direct Closure" if payload.user_role == "Purchase Executive" else "Site Initiated Closure")

    if existing:
        db.execute(
            text("""
                UPDATE project_closures
                SET status = :st, origin_source = :orig, requested_by_id = :ruid,
                    requested_by_name = :rname, requested_by_role = :rrole,
                    handover_date = :hdate, deposit_recovery_notes = :dep,
                    request_remarks = :rem, requested_at = :rat,
                    assigned_pm_id = COALESCE(:pmid, assigned_pm_id),
                    updated_at = :uat
                WHERE UPPER(TRIM(project_code)) = :pcode
            """),
            {
                "st": new_status, "orig": origin_src, "ruid": payload.user_id,
                "rname": payload.user_name, "rrole": payload.user_role,
                "hdate": payload.handover_date, "dep": payload.deposit_recovery_notes,
                "rem": payload.remarks, "rat": now_ist, "pmid": pm_id,
                "uat": now_ist, "pcode": norm_code
            }
        )
    else:
        db.execute(
            text("""
                INSERT INTO project_closures (
                    project_code, project_name, status, origin_source,
                    requested_by_id, requested_by_name, requested_by_role,
                    handover_date, deposit_recovery_notes, request_remarks,
                    requested_at, assigned_pm_id, updated_at
                ) VALUES (
                    :pcode, :pname, :st, :orig,
                    :ruid, :rname, :rrole,
                    :hdate, :dep, :rem,
                    :rat, :pmid, :uat
                )
            """),
            {
                "pcode": clean_code, "pname": p_name, "st": new_status, "orig": origin_src,
                "ruid": payload.user_id, "rname": payload.user_name, "rrole": payload.user_role,
                "hdate": payload.handover_date, "dep": payload.deposit_recovery_notes,
                "rem": payload.remarks, "rat": now_ist, "pmid": pm_id, "uat": now_ist
            }
        )
    db.commit()

    # Notify Assigned PM (or all PMs if unassigned)
    notify_ids = [pm_id] if pm_id else [
        u.id for u in db.query(models.User).filter(models.User.role == "Project Manager", models.User.is_active == True).all()
    ]
    dispatch_closure_notifications(
        db=db,
        background_tasks=background_tasks,
        recipient_user_ids=notify_ids,
        notif_type="action",
        title=f"Project Closure Requested: {clean_code}",
        bell_message=f"Project Closure requested for {clean_code} by {payload.user_name} ({payload.user_role}). Review & approve handover.",
        email_subject=f"{payload.user_name} ({payload.user_role}) has requested Project Closure for {clean_code} ({p_name}). Please review open POs/claims and approve Step 2 handover.",
        project_code=clean_code,
        project_name=p_name,
        status_label=new_status
    )

    return {"project_code": clean_code, "status": new_status, "message": "Closure request routed to Project Manager."}


@app.put("/api/projects/{project_code}/pm-approve-closure")
def pm_approve_project_closure_step2(
    project_code: str,
    payload: PMClosureDecisionPayload,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db)
):
    """Step 2: Project Manager verifies site handover & forwards to Accounts / Director for final lock (or returns to Active)."""
    clean_code = project_code.strip()
    norm_code = clean_code.upper()
    existing = get_project_closure_map(db).get(norm_code)
    if not existing:
        raise HTTPException(status_code=404, detail="Closure request record not found for this project.")
    if existing.get("status") == "PROJECT CLOSED":
        raise HTTPException(status_code=400, detail="Project is already permanently closed.")

    now_ist = get_ist_time()
    p_name = existing.get("project_name") or clean_code

    if payload.action.upper() == "REJECT":
        new_status = "Active"
        db.execute(
            text("""
                UPDATE project_closures
                SET status = 'Active', pm_approved_by = :pmby, pm_remarks = :pmrem,
                    pm_approved_at = :pmat, updated_at = :uat
                WHERE UPPER(TRIM(project_code)) = :pcode
            """),
            {"pmby": payload.user_name, "pmrem": payload.remarks, "pmat": now_ist, "uat": now_ist, "pcode": norm_code}
        )
        db.commit()

        if existing.get("requested_by_id"):
            dispatch_closure_notifications(
                db=db,
                background_tasks=background_tasks,
                recipient_user_ids=[existing["requested_by_id"]],
                notif_type="alert",
                title=f"Closure Placed on Hold: {clean_code}",
                bell_message=f"PM {payload.user_name} returned Project Closure for {clean_code} to Active. Note: {payload.remarks}",
                email_subject=f"Project Manager {payload.user_name} placed the closure of {clean_code} on hold. Reason: {payload.remarks}",
                project_code=clean_code,
                project_name=p_name,
                status_label="Returned to Active"
            )
        return {"project_code": clean_code, "status": new_status, "message": "Closure returned to Active state."}

    # APPROVE -> Move to Step 3 (Accounts / Director Final Seal)
    new_status = "PM Cleared - Pending Final Closure"
    db.execute(
        text("""
            UPDATE project_closures
            SET status = :st, pm_approved_by = :pmby, pm_remarks = :pmrem,
                pm_approved_at = :pmat, updated_at = :uat
            WHERE UPPER(TRIM(project_code)) = :pcode
        """),
        {"st": new_status, "pmby": payload.user_name, "pmrem": payload.remarks, "pmat": now_ist, "uat": now_ist, "pcode": norm_code}
    )
    db.commit()

    fin_and_directors = db.query(models.User).filter(
        models.User.role.in_(["Accounts", "Accounts Executive", "Finance Manager", "Director"]),
        models.User.is_active == True
    ).all()
    dispatch_closure_notifications(
        db=db,
        background_tasks=background_tasks,
        recipient_user_ids=[u.id for u in fin_and_directors],
        notif_type="critical",
        title=f"Final Project Lock Pending: {clean_code}",
        bell_message=f"PM {payload.user_name} cleared {clean_code} for closure. Execute Step 3 Final Lock & Lease Termination.",
        email_subject=f"Project Manager {payload.user_name} has approved Step 2 handover for {clean_code} ({p_name}). Ready for final financial lock in Projects & Closure.",
        project_code=clean_code,
        project_name=p_name,
        status_label=new_status
    )

    return {"project_code": clean_code, "status": new_status, "message": "Step 2 approved and forwarded for final lock."}


@app.put("/api/projects/{project_code}/finalize-closure")
def finalize_and_hard_lock_project_step3(
    project_code: str,
    payload: FinalizeProjectClosurePayload,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db)
):
    """
    Step 3: Accounts / Director executes Final Financial Seal & Hard Lock:
    1. Marks project_closures.status = 'PROJECT CLOSED'
    2. Automatically terminates all active recurring leases (VEHICLE, ACCOMMODATION, SUBSCRIPTION) on this project
    3. Notifies all project stakeholders + Purchase + PM in plain English
    """
    clean_code = project_code.strip()
    norm_code = clean_code.upper()
    existing = get_project_closure_map(db).get(norm_code)
    if not existing:
        raise HTTPException(status_code=404, detail="Closure workflow record not found.")
    if existing.get("status") == "PROJECT CLOSED":
        raise HTTPException(status_code=400, detail="Project is already permanently closed.")

    now_ist = get_ist_time()
    p_name = existing.get("project_name") or clean_code

    # 1. Auto-terminate all active recurring contracts/leases on this project_code
    project_tickets = db.query(models.MaterialTicket).filter(
        models.MaterialTicket.project_code.ilike(clean_code)
    ).all()

    terminated_count = 0
    stakeholder_ids = []
    if existing.get("requested_by_id"):
        stakeholder_ids.append(existing["requested_by_id"])
    if existing.get("assigned_pm_id"):
        stakeholder_ids.append(existing["assigned_pm_id"])

    inactive_statuses = {"Contract Terminated & Closed", "Closed / Completed", "Rejected"}

    for t in project_tickets:
        stakeholder_ids.extend([t.coordinator_id, t.assigned_site_manager_id, t.assigned_project_manager_id])
        w_quotes = db.query(models.Quotation).filter(
            models.Quotation.ticket_number == t.ticket_number,
            models.Quotation.is_selected == True
        ).all()
        primary_q = w_quotes[0] if w_quotes else None
        is_recurring_lease = (primary_q and getattr(primary_q, "is_recurring", False)) or (t.category in ["VEHICLE", "ACCOMMODATION", "SUBSCRIPTION"])

        if is_recurring_lease and t.status not in inactive_statuses:
            prev_status = t.status
            t.status = "Contract Terminated & Closed"
            terminated_count += 1
            db.add(models.TicketHistory(
                ticket_number=t.ticket_number,
                user_name=payload.user_name,
                action_taken="Auto-Terminated on Project Closure",
                remarks=(
                    f"Recurring {t.category} lease automatically terminated from '{prev_status}' upon official "
                    f"Step 3 Project Closure of {clean_code} by {payload.user_name} ({payload.user_role}). "
                    f"Future monthly rent alerts stopped."
                )
            ))

    # 2. Seal project_closures record as 'PROJECT CLOSED'
    db.execute(
        text("""
            UPDATE project_closures
            SET status = 'PROJECT CLOSED',
                finalized_by = :fby,
                finalized_role = :frole,
                final_remarks = :frem,
                finalized_at = :fat,
                terminated_leases_count = :tcnt,
                updated_at = :uat
            WHERE UPPER(TRIM(project_code)) = :pcode
        """),
        {
            "fby": payload.user_name,
            "frole": payload.user_role,
            "frem": payload.remarks,
            "fat": now_ist,
            "tcnt": terminated_count,
            "uat": now_ist,
            "pcode": norm_code
        }
    )
    db.commit()

    # 3. Notify Purchase Executives + PM + Site Manager + Site Coordinator
    purchase_users = db.query(models.User).filter(
        models.User.role == "Purchase Executive",
        models.User.is_active == True
    ).all()
    stakeholder_ids.extend([pe.id for pe in purchase_users])

    dispatch_closure_notifications(
        db=db,
        background_tasks=background_tasks,
        recipient_user_ids=stakeholder_ids,
        notif_type="info",
        title=f"Project Officially Closed: {clean_code}",
        bell_message=(
            f"Project {clean_code} is now OFFICIALLY CLOSED & LOCKED by {payload.user_name}. "
            f"{terminated_count} active lease(s) stopped; new requests disabled."
        ),
        email_subject=(
            f"Project {clean_code} ({p_name}) has been officially closed and locked by {payload.user_name} ({payload.user_role}). "
            f"{terminated_count} recurring lease(s) were automatically terminated and new requests/claims are now disabled."
        ),
        project_code=clean_code,
        project_name=p_name,
        status_label="PROJECT CLOSED & LOCKED"
    )

    return {
        "project_code": clean_code,
        "status": "PROJECT CLOSED",
        "terminated_leases_count": terminated_count,
        "message": f"Project {clean_code} is now permanently CLOSED & LOCKED ({terminated_count} active recurring lease(s) terminated)."
    }

# =====================================================================
# 🕒 APSCHEDULER: AUTOMATED LEASE & 5-DAY MILESTONE NOTIFICATIONS
# =====================================================================
def check_upcoming_lease_billings():
    db = SessionLocal()
    try:
        today = get_ist_time().date()
        target_day = today.day + 3
        
        # 1. Check for Monthly Billing Trigger Dates 3 days out
        upcoming_billings = db.query(models.PurchaseOrder, models.MaterialTicket, models.Quotation)\
            .join(models.MaterialTicket, models.PurchaseOrder.ticket_number == models.MaterialTicket.ticket_number)\
            .join(models.Quotation, models.Quotation.ticket_number == models.MaterialTicket.ticket_number)\
            .filter(
                models.Quotation.is_selected == True,
                models.Quotation.is_recurring == True,
                models.Quotation.billing_trigger_date == target_day,
                models.MaterialTicket.status.notin_(["Contract Terminated & Closed", "Rejected", "Closed / Completed"])
            ).all()
        accounts_users = db.query(models.User).filter(models.User.role.in_(["Accounts Executive", "Finance Manager"]), models.User.is_active == True).all()
        for po, ticket, quote in upcoming_billings:
            pm = db.query(models.User).filter(models.User.id == ticket.assigned_project_manager_id).first()
            recipients = accounts_users + ([pm] if pm else [])
            
            for user in recipients:
                if user.email:
                    send_workflow_email(
                        recipient_email=user.email,
                        recipient_name=user.name,
                        subject=f"Upcoming Rent/Lease Billing: {po.po_number} due in 3 Days",
                        ticket_number=po.po_number,
                        project_name=ticket.project_name,
                        status="Action Required: Renew or Process Payment"
                    )

        # 2. Check for Hard Contract Expiry 3 days out
        target_expiry_date = today + timedelta(days=3)
        expiring_contracts = db.query(models.PurchaseOrder, models.MaterialTicket, models.Quotation)\
            .join(models.MaterialTicket, models.PurchaseOrder.ticket_number == models.MaterialTicket.ticket_number)\
            .join(models.Quotation, models.Quotation.ticket_number == models.MaterialTicket.ticket_number)\
            .filter(
                models.Quotation.is_selected == True,
                models.Quotation.is_recurring == True,
                models.Quotation.contract_end_date == target_expiry_date,
                models.MaterialTicket.status.notin_(["Contract Terminated & Closed", "Rejected"])
            ).all()
        for po, ticket, quote in expiring_contracts:
            pm = db.query(models.User).filter(models.User.id == ticket.assigned_project_manager_id).first()
            if pm and pm.email:
                send_workflow_email(
                    recipient_email=pm.email,
                    recipient_name=pm.name,
                    subject=f"CRITICAL: Lease Contract Expiry for {po.po_number} in 3 Days",
                    ticket_number=po.po_number,
                    project_name=ticket.project_name,
                    status="URGENT: Review Renewal Options"
                )

        # 3. Check for 5-Day Pre-Due Milestone Balance Payments (Independent of GRN)
        due_alerts = get_milestone_balance_due_alerts(db)
        purchase_execs = db.query(models.User).filter(
            models.User.role == "Purchase Executive",
            models.User.is_active == True
        ).all()
        for alert_item in due_alerts:
            if 0 <= int(alert_item["days_left"]) <= 5 and not alert_item["pm_approval_requested"]:
                for pe in purchase_execs:
                    if pe.email:
                        send_workflow_email(
                            recipient_email=pe.email,
                            recipient_name=pe.name,
                            subject=f"5-Day Payment Clause Alert: {alert_item['po_number']} Balance Due on {alert_item['due_date']}",
                            ticket_number=alert_item["po_number"],
                            project_name=alert_item["project_name"],
                            status=f"Pending Balance ₹{alert_item['remaining_balance']:,.2f} ({alert_item['days_left']} days left) — Forward to PM"
                        )
    except Exception as e:
        logger.error(f"Automated Lease & Milestone Check Failed: {str(e)}")
    finally:
        db.close()

# Start Schema Auto-Migration & Background Scheduler when FastAPI boots up
@app.on_event("startup")
def start_scheduler():
    ensure_system_schema()
    scheduler = BackgroundScheduler()
    # Runs once a day at 9:00 AM IST
    scheduler.add_job(check_upcoming_lease_billings, 'cron', hour=9, minute=0)
    scheduler.start()
    logger.info("Aarvi Encon APScheduler & Schema Check started successfully.")

# --- SYSTEM HEALTH ROUTER ---
@app.get("/")
def connection_ping():
    return {"status": "online", "message": "Aarvi Encon SCM Routing Router fully initialized."}