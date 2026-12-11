# Aarvi Procure — Corporate Procurement & Project Financial ERP

**Aarvi Procure** is an end-to-end corporate procurement, site expense, contract lifecycle, and project financial ERP web application built specifically for **Aarvi Encon Limited**. It digitizes and controls the entire operational loop—from a field coordinator raising a site material or expense request, through multi-tier technical vetting, competitive vendor bidding, automated Purchase Order generation, Accounts disbursement, Goods Receipt Note (GRN) inspection, and client reimbursement recovery, all the way to 3-step project closure.

---

## 🏗️ System Architecture & Production Tech Stack

| Layer | Technologies | Purpose |
| :--- | :--- | :--- |
| **Frontend** | React (Vite), Tailwind CSS, Lucide Icons, Axios | Single-page application deployed on **Vercel** with role-based route protection and automatic Axios JWT session management. |
| **Backend** | Python FastAPI (`v3.5.0`), SQLAlchemy, APScheduler, `xhtml2pdf`, `python-docx` | REST API deployed on **Render** featuring background job scheduling, pure-Python PDF/DOCX PO generation, and automated email/bell notifications. |
| **Database** | Neon Serverless PostgreSQL | Stores users, material tickets, line items, vendor quotations, audit trails, purchase orders, expense claims, annual rate contracts, notifications, and project closure states. |
| **Cloud Storage** | Cloudinary | Centralized vault for vendor quotations, signed POs, Proforma/Tax invoices, NEFT/UTR payment advices, GRN challans, expense receipts, ARC contracts, and 7-slot vendor KYC documents. |
| **Security & Backups** | HS256 JWT, Bcrypt, GitHub Actions, GPG (AES-256) | Zero-trust token authentication, legacy password auto-hashing, 15-minute brute-force login lockout, hardened HTTP headers, disabled public Swagger docs in production, Neon snapshots, and automated nightly encrypted `pg_dump` artifacts. |

---

## 🚀 Core Functional Modules & Workflows

### 1. Multi-Channel Requisition & Dual-Signature Vetting Loop
* **Categorized Site Requests:** Site Coordinators raise requests across `GOODS`, `VEHICLE`, `ACCOMMODATION`, `FOOD`, and `SUBSCRIPTION` routed through Site Managers and Project Managers.
* **Cell-Level Negotiation Loop:** Interactive review workflow where managers propose counter-edits and coordinators apply final sign-off before locking technical specifications.
* **Fast-Track Execution:** Includes **Purchase Direct** tickets (routing directly to Sourcing) and **Manager Fast-Track POs** (instant draft PO generation for urgent site needs).

### 2. Sourcing Desk, Competitive Bidding & Annual Rate Contracts (ARC)
* **Comparative Bidding:** Purchase Executives attach multiple vendor quotes, delivery timelines, and split milestone payment terms (e.g., advance percentage + balance due days).
* **ARC Vault & Call-Off Engine:** Tracks pre-negotiated multi-unit vendor rate contracts, real-time remaining quantity pools, validity dates, and instant call-off drawdowns.
* **Automated Approval Routing:** Standard orders route to the Project Manager; high-value orders (total > ₹10 Lakh or unit price > ₹2.5 Lakh) automatically escalate to the Executive Director Board.

### 3. Automated PO Generation, Digital Seal & Invoice Gates
* **Native Document Engine:** Generates customizable HTML templates, vector PDFs, and editable `.docx` Purchase Orders with category-specific legal terms and GST calculations.
* **Compliance & Tax Gates:** Tracks digital signing, Proforma Invoice (PI) uploads, PM financial verification gates, final Tax Invoices, and GSTR-2B portal reflection status.

### 4. Accounts Disbursement, Milestone Alerts & Payment Notifications
* **Centralized Payout Ledger:** Manages pending PO disbursements and site expense payouts with bank transfer amounts, TDS deductions, partial/balance tracking, and UTR/payment advice uploads.
* **5-Day Pre-Due Milestone Alerts:** Automatically flags upcoming split-payment balances 5 days before the due date and routes payment packets to PMs for clearance.
* **Multi-Stakeholder Alerts:** Dispatches plain-English emails and persistent in-app bell notifications to the Project Manager, Site Manager, Purchase Executive, and Site Coordinator upon every payout.

### 5. Site GRN Inspection & Recurring Lease Lifecycle Management
* **Goods Receipt Notes (GRN):** Site Coordinators log **100% Clean Delivery**, **Short/Partial Delivery**, or **Critical Material Discrepancy** (flagging defects/shortages to pause payouts).
* **Recurring Lease Controls:** Manages monthly logbooks for Vehicle, Guest House, and Software Subscription contracts—including variable extra KM/fuel approval workflows, automated 3-day billing/expiry reminders, contract renewals, and early contract truncation with security deposit adjustments.

### 6. Employee & Vendor Site Expense Claims + Client Recovery Desk
* **Field Expense Submission:** Supports both Employee claims and Vendor spot bills with receipt uploads and a **Billable to Client (Reimbursable)** flag.
* **End-to-End Recovery Loop:** Flows through Project Manager verification $\rightarrow$ Accounts NEFT payout $\rightarrow$ Invoice & Recovery Desk for client billing and payment recovery tracking.

### 7. Executive Director Analytics & Projects 360° Closure Command Center
* **Executive Analytics:** Real-time KPIs breaking down cumulative spend, active monthly lease burn, reimbursable vs. internal cost ratios, category spend, and per-PM performance.
* **Projects 360° & 3-Step Closure:** Audits open tickets, unpaid PO balances, pending claims, and security deposits per project, executing a 3-step closure (`Site/Purchase Request` $\rightarrow$ `PM Handover Approval` $\rightarrow$ `Accounts/Director Hard Lock`) that automatically terminates active recurring leases and blocks any new requests or claims on closed projects.

---

## 📁 Repository Structure

```text
aarvi-procure-system/
├── .github/
│   └── workflows/
│       └── nightly-db-backup.yml   # Automated nightly AES-256 encrypted Neon DB backup
├── backend/
│   ├── main.py                     # FastAPI application, JWT middleware, workflows & PDF/DOCX engine
│   ├── models.py                   # SQLAlchemy ORM models
│   ├── database.py                 # PostgreSQL connection & session management
│   ├── email_service.py            # Automated HTML workflow & payment email dispatcher
│   └── requirements.txt            # Python dependencies
└── frontend/
    ├── src/
    │   ├── main.jsx                # Global Axios JWT interceptor & auto-logout handler
    │   ├── App.jsx                 # Role-based routing & layout shell
    │   └── components/             # Role dashboards, PO editor, ARC vault, Analytics & Project Closure UI
    └── package.json
