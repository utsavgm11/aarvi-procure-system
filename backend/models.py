# backend/models.py
from datetime import datetime, timedelta
from sqlalchemy import Column, Float, Integer, String, Numeric, Boolean, DateTime, ForeignKey, Text, Date
from database import Base

# 🎯 Global IST Time Function
def get_ist_time():
    return datetime.utcnow() + timedelta(hours=5, minutes=30)


class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    empcode = Column(String(50), unique=True, nullable=False, index=True)
    name = Column(String, nullable=False)
    email = Column(String, unique=True, nullable=False)
    password_hash = Column(String, nullable=False)
    role = Column(String, nullable=False)

    is_active = Column(Boolean, default=True)
    created_at = Column(DateTime, default=get_ist_time)


class MaterialTicket(Base):
    __tablename__ = "material_tickets"

    id = Column(Integer, primary_key=True, index=True)
    ticket_number = Column(String, unique=True, nullable=False)
    project_code = Column(String, nullable=False)
    project_name = Column(String, nullable=False)
    coordinator_id = Column(Integer, ForeignKey("users.id"))

    assigned_site_manager_id = Column(Integer, ForeignKey("users.id"), nullable=True)
    assigned_project_manager_id = Column(Integer, ForeignKey("users.id"), nullable=False)

    category = Column(String, default="GOODS")
    status = Column(String, default="Pending Site Manager")

    # 🎯 UPDATE #3: Direct Ticket Origin & Creator Tracking
    origin_source = Column(String(100), default="Site Coordinator")  # "Site Coordinator", "Purchase Direct", "Manager Fast-Track"
    created_by_name = Column(String(255), nullable=True)
    created_by_role = Column(String(100), nullable=True)

    created_at = Column(DateTime, default=get_ist_time)


class TicketItem(Base):
    __tablename__ = "ticket_items"

    id = Column(Integer, primary_key=True, index=True)
    ticket_number = Column(String, ForeignKey("material_tickets.ticket_number", ondelete="CASCADE"))
    item_index = Column(Integer, nullable=False)
    product_description = Column(Text, nullable=False)
    make_brand = Column(String, nullable=True)
    quantity = Column(Integer, nullable=False)
    purpose = Column(String, nullable=False)

    is_reimbursable = Column(Boolean, default=False)
    reimbursement_notes = Column(Text, nullable=True)

    created_at = Column(DateTime, default=get_ist_time)
    item_type = Column(String, default="Consumable")
    expense_category = Column(String(50), default="Non-Reimbursable")


class Quotation(Base):
    __tablename__ = "quotations"

    id = Column(Integer, primary_key=True, index=True)
    ticket_number = Column(String, ForeignKey("material_tickets.ticket_number", ondelete="CASCADE"))
    item_index = Column(Integer, nullable=False)
    vendor_name = Column(String, nullable=False)
    total_amount = Column(Numeric(12, 2), nullable=False)
    product_description = Column(Text, nullable=True)
    make_brand = Column(String, nullable=True)
    quantity = Column(Integer, nullable=True)
    unit_price = Column(Numeric(12, 2), nullable=True)
    gst_percentage = Column(Numeric(5, 2), nullable=True)
    freight_charges = Column(Numeric(12, 2), nullable=True)
    time_of_delivery = Column(String, nullable=True)
    payment_terms = Column(String, nullable=True)

    # 🎯 UPDATE #2: Milestone Payment Clauses & ARC Reference
    advance_percentage = Column(Float, default=0.0)
    balance_due_days = Column(Integer, default=0)
    arc_id = Column(Integer, nullable=True)
    arc_number = Column(String(100), nullable=True)

    contract_start_date = Column(Date, nullable=True)
    contract_end_date = Column(Date, nullable=True)
    file_url = Column(String, nullable=True)
    special_terms = Column(Text, nullable=True)
    is_selected = Column(Boolean, default=False)
    uploaded_at = Column(DateTime, default=get_ist_time)

    quality_remarks = Column(Text, nullable=True)

    vendor_address = Column(Text, nullable=True)
    vendor_contact = Column(String, nullable=True)
    vendor_email = Column(String, nullable=True)
    delivery_address = Column(Text, nullable=True)
    site_contact_person = Column(String, nullable=True)
    site_contact_phone = Column(String, nullable=True)
    base_total_value = Column(Numeric(12, 2), default=0.00)
    net_amount_payable = Column(Numeric(12, 2), default=0.00)

    # 🎯 Unified Recurring / Subscription Fields
    is_recurring = Column(Boolean, default=False)
    recurring_type = Column(String, default="FIXED_LEASE")
    billing_cycle = Column(String, default="MONTHLY")
    contract_tenure_months = Column(Integer, default=1)
    monthly_rate = Column(Numeric(12, 2), default=0.00)
    approved_spending_cap = Column(Numeric(12, 2), default=0.00)

    # 🎯 Financial Offset & Trigger Constraints
    security_deposit_amount = Column(Float, default=0.0)
    billing_trigger_date = Column(Integer, default=5)


class TicketHistory(Base):
    __tablename__ = "ticket_history"

    id = Column(Integer, primary_key=True, index=True)
    ticket_number = Column(String, ForeignKey("material_tickets.ticket_number", ondelete="CASCADE"))
    user_name = Column(String, nullable=False)
    action_taken = Column(String, nullable=False)
    remarks = Column(Text, nullable=True)
    timestamp = Column(DateTime, default=get_ist_time)


class PurchaseOrder(Base):
    __tablename__ = "purchase_orders"

    id = Column(Integer, primary_key=True, index=True)
    po_number = Column(String, unique=True, nullable=False)
    ticket_number = Column(String, ForeignKey("material_tickets.ticket_number", ondelete="CASCADE"))
    generated_at = Column(DateTime, default=get_ist_time)
    pdf_url = Column(String, nullable=False)

    signed_po_url = Column(String, nullable=True)

    invoice_no = Column(String, nullable=True)
    invoice_date = Column(String, nullable=True)
    invoice_remark = Column(String, nullable=True)
    invoice_duration = Column(String, nullable=True)
    proforma_invoice_url = Column(String, nullable=True)

    tax_invoice_no = Column(String, nullable=True)
    tax_invoice_date = Column(String, nullable=True)
    tax_invoice_url = Column(String, nullable=True)

    utr_no = Column(String, nullable=True)
    payment_date = Column(String, nullable=True)
    payment_remark = Column(String, nullable=True)
    payment_advice_url = Column(String, nullable=True)

    disbursed_amount = Column(Numeric(12, 2), default=0.00)

    # 🎯 Accounts Tax Tracking
    tds_deducted = Column(Numeric(12, 2), default=0.00)

    # 🎯 GST Portal Verification Flow
    gst_status = Column(String, default="Pending")
    gst_clearance_date = Column(String, nullable=True)
    gst_verified_by = Column(String, nullable=True)

    # 🎯 UPDATE #2: ARC Call-Off & Milestone Balance PM Approval Gate
    arc_id = Column(Integer, nullable=True)
    arc_number = Column(String(100), nullable=True)
    advance_percentage = Column(Float, default=0.0)
    balance_due_days = Column(Integer, default=0)
    balance_due_date = Column(String(50), nullable=True)
    balance_pm_status = Column(String(50), default="NONE")  # "NONE", "PENDING_PM", "APPROVED", "CLEARED"
    balance_invoice_url = Column(Text, nullable=True)
    balance_remarks = Column(Text, nullable=True)


class Vendor(Base):
    __tablename__ = "vendors"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, unique=True, index=True)
    address = Column(String)
    contact_number = Column(String)
    email = Column(String)
    is_active = Column(Boolean, default=True)

    # 🎯 Financial & Tax Identifiers
    gst_number = Column(String, nullable=True)
    pan_number = Column(String, nullable=True)
    bank_details = Column(Text, nullable=True)

    # 🎯 7-Slot Document Vault URLs
    aadhar_url = Column(String, nullable=True)
    pan_url = Column(String, nullable=True)
    reg_cert_url = Column(String, nullable=True)
    gst_cert_url = Column(String, nullable=True)
    electricity_bill_url = Column(String, nullable=True)
    cancelled_cheque_url = Column(String, nullable=True)
    iso_cert_url = Column(String, nullable=True)


# =====================================================================
# 🎯 UPDATE #1: EMPLOYEE & VENDOR SITE EXPENSE + PM APPROVAL + RECOVERY
# =====================================================================
class ExpenseClaim(Base):
    __tablename__ = "expense_claims"

    id = Column(Integer, primary_key=True, index=True)
    claim_number = Column(String, unique=True, nullable=False, index=True)

    # Expense Classification & Project Context
    expense_type = Column(String(50), default="Employee")  # "Employee" or "Vendor"
    project_code = Column(String, nullable=False)
    project_name = Column(String(255), nullable=True)

    # Project Manager Approval Gate
    assigned_pm_id = Column(Integer, ForeignKey("users.id"), nullable=True)
    project_manager_name = Column(String(255), nullable=True)
    pm_remarks = Column(Text, nullable=True)
    pm_approved_at = Column(DateTime, nullable=True)

    # Submitter Tracking
    submitted_by_id = Column(Integer, ForeignKey("users.id"), nullable=True)
    submitted_by_name = Column(String(255), nullable=True)

    # Employee Details (Also holds fallback identifiers for Vendor claims)
    emp_code = Column(String, nullable=False)
    emp_name = Column(String, nullable=False)

    # Vendor Spot Bill Details (Populated when expense_type == "Vendor")
    vendor_name = Column(String(255), nullable=True)
    vendor_invoice_no = Column(String(255), nullable=True)

    # Expense Details
    expense_category = Column(String, nullable=False)
    total_amount = Column(Numeric(12, 2), nullable=False)
    remarks = Column(Text, nullable=True)
    receipt_url = Column(String, nullable=True)
    is_billable_to_client = Column(Boolean, default=False)

    # Lifecycle Status: "Pending PM Approval", "Rejected by PM", "Pending Accounts", "Paid to Employee", "Invoiced to Client", "Recovered"
    status = Column(String, default="Pending PM Approval")

    # Accounts Payout Phase
    neft_utr = Column(String, nullable=True)
    paid_at = Column(DateTime, nullable=True)

    # Invoice & Recovery Phase
    client_invoice_no = Column(String, nullable=True)
    invoiced_at = Column(DateTime, nullable=True)
    is_recovered = Column(Boolean, default=False)
    recovered_at = Column(DateTime, nullable=True)

    created_at = Column(DateTime, default=get_ist_time)


# =====================================================================
# 🎯 UPDATE #2: ANNUAL RATE CONTRACTS (ARC) & DRAWDOWN LEDGER
# =====================================================================
class RateContract(Base):
    __tablename__ = "rate_contracts"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    arc_number = Column(String(100), unique=True, nullable=False, index=True)

    vendor_name = Column(String(255), nullable=False)
    vendor_address = Column(Text, nullable=True)
    vendor_contact = Column(String(100), nullable=True)
    vendor_email = Column(String(255), nullable=True)

    product_description = Column(Text, nullable=False)
    make_brand = Column(String(255), nullable=True)
    unit_price = Column(Numeric(12, 2), nullable=False)
    gst_percentage = Column(Numeric(5, 2), default=18.0)

    total_quantity = Column(Integer, nullable=False)
    remaining_quantity = Column(Integer, nullable=False)

    valid_from = Column(String(50), nullable=True)
    valid_until = Column(String(50), nullable=True)

    payment_terms = Column(Text, nullable=True)
    advance_percentage = Column(Float, default=0.0)
    balance_due_days = Column(Integer, default=0)

    contract_file_url = Column(Text, nullable=True)
    remarks = Column(Text, nullable=True)
    is_active = Column(Boolean, default=True)
    created_by = Column(String(255), nullable=True)
    created_at = Column(DateTime, default=get_ist_time)


class RateContractDrawdown(Base):
    __tablename__ = "rate_contract_drawdowns"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    arc_id = Column(Integer, ForeignKey("rate_contracts.id", ondelete="CASCADE"), nullable=False)
    arc_number = Column(String(100), nullable=False, index=True)

    ticket_number = Column(String(100), nullable=False, index=True)
    po_number = Column(String(100), nullable=True)
    project_code = Column(String(100), nullable=True)
    project_name = Column(String(255), nullable=True)
    item_index = Column(Integer, nullable=True)

    quantity_drawn = Column(Integer, nullable=False)
    balance_after = Column(Integer, nullable=False)

    invoice_no = Column(String(100), nullable=True)
    invoice_date = Column(String(50), nullable=True)
    invoice_url = Column(Text, nullable=True)
    remarks = Column(Text, nullable=True)

    created_by = Column(String(255), nullable=True)
    created_at = Column(DateTime, default=get_ist_time)


# =====================================================================
# 🎯 UPDATE #4: PERSISTENT IN-APP NOTIFICATIONS (PAYMENT & SYSTEM ALERTS)
# =====================================================================
class SystemNotification(Base):
    __tablename__ = "system_notifications"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    notif_type = Column(String(50), default="payment")  # "payment", "info", "alert", "action", "critical"
    title = Column(String(255), nullable=True)
    message = Column(Text, nullable=False)
    reference_no = Column(String(100), nullable=True, index=True)
    link = Column(String(255), nullable=True)
    is_read = Column(Boolean, default=False, index=True)
    created_at = Column(DateTime, default=get_ist_time)


# =====================================================================
# 🎯 UPDATE #5: 3-STEP PROJECT CLOSURE & FINANCIAL HARD-LOCK LEDGER
# =====================================================================
class ProjectClosure(Base):
    __tablename__ = "project_closures"

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    project_code = Column(String(100), unique=True, nullable=False, index=True)
    project_name = Column(String(255), nullable=True)

    # Lifecycle Status: "Active", "Closure Requested - Pending PM", "PM Cleared - Pending Final Closure", "PROJECT CLOSED"
    status = Column(String(100), default="Active", index=True)
    origin_source = Column(String(100), default="Site Initiated Closure")  # "Site Initiated Closure" or "Purchase Direct Closure"

    # Step 1: Closure Initiation
    requested_by_id = Column(Integer, ForeignKey("users.id"), nullable=True)
    requested_by_name = Column(String(255), nullable=True)
    requested_by_role = Column(String(100), nullable=True)
    handover_date = Column(String(50), nullable=True)
    deposit_recovery_notes = Column(Text, nullable=True)
    request_remarks = Column(Text, nullable=True)
    requested_at = Column(DateTime, nullable=True)

    # Step 2: Project Manager Handover Approval
    assigned_pm_id = Column(Integer, ForeignKey("users.id"), nullable=True)
    pm_approved_by = Column(String(255), nullable=True)
    pm_remarks = Column(Text, nullable=True)
    pm_approved_at = Column(DateTime, nullable=True)

    # Step 3: Accounts / Director Final Financial Seal & Hard Lock
    finalized_by = Column(String(255), nullable=True)
    finalized_role = Column(String(100), nullable=True)
    final_remarks = Column(Text, nullable=True)
    finalized_at = Column(DateTime, nullable=True)
    terminated_leases_count = Column(Integer, default=0)

    updated_at = Column(DateTime, default=get_ist_time, onupdate=get_ist_time)