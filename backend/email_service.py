# email_service.py
import smtplib
import os
import logging
import socket
from datetime import date
from typing import Optional, Dict, Any
from email.mime.text import MIMEText
from email.mime.multipart import MIMEMultipart

# Attempt to load local .env file securely (for local testing)
try:
    from dotenv import load_dotenv
    load_dotenv()
except ImportError:
    pass

logger = logging.getLogger("AarviProcure")

# 🎯 FORCE IPv4 FOR CLOUD HOSTING (Render / Heroku)
# Prevents "[Errno 101] Network is unreachable" on Render containers
def force_ipv4():
    old_getaddrinfo = socket.getaddrinfo
    def new_getaddrinfo(*args, **kwargs):
        responses = old_getaddrinfo(*args, **kwargs)
        return [r for r in responses if r[0] == socket.AF_INET]
    socket.getaddrinfo = new_getaddrinfo

force_ipv4()

# -------------------------------------------------------------------
# SMTP CONFIGURATION (GMAIL SETUP)
# -------------------------------------------------------------------
SMTP_SERVER = "smtp.gmail.com"
SMTP_PORT = 587

# 🚨 SECURITY: Loaded securely from Environment Variables in Render / .env
SENDER_EMAIL = os.getenv("SENDER_EMAIL")
SENDER_PASSWORD = os.getenv("SENDER_PASSWORD")

# -------------------------------------------------------------------
# 🛡️ DAILY EMAIL SAFETY CAP ENGINE
# -------------------------------------------------------------------
DAILY_LIMIT = 400  # Strict daily cap buffer
email_counter = 0
last_reset_date = date.today()


def send_workflow_email(
    recipient_email: str,
    recipient_name: str,
    subject: str,
    ticket_number: str,
    project_name: str,
    status: str,
    action_link: str = "https://procure.aarviencon.com",
    payment_details: Optional[Dict[str, Any]] = None
):
    """
    Synchronous SMTP dispatch function executed inside FastAPI BackgroundTasks.
    Supports both standard workflow alerts and rich Update #4 Payment Completion breakdowns.
    """
    global email_counter, last_reset_date

    # 🚨 SAFEGUARD: Ensure credentials exist before trying to connect
    if not SENDER_EMAIL or not SENDER_PASSWORD:
        logger.error("❌ [EMAIL FAILED] -> SENDER_EMAIL or SENDER_PASSWORD missing from Environment Variables!")
        return

    # Auto-reset the email counter at midnight
    today = date.today()
    if today != last_reset_date:
        last_reset_date = today
        email_counter = 0

    # 🛡️ SAFEGUARD CHECK: Stop sending emails if daily cap is reached
    if email_counter >= DAILY_LIMIT:
        logger.warning(
            f"⚠️ [SAFETY CAP ACTIVATED] Daily limit of {DAILY_LIMIT} emails reached today. "
            f"Email skipped for {recipient_email}. Recorded in-app only."
        )
        return

    if not recipient_email or "@" not in recipient_email:
        logger.warning(f"⚠️ Email skipped: Invalid recipient address '{recipient_email}'")
        return

    try:
        msg = MIMEMultipart("alternative")
        msg["Subject"] = f"[{ticket_number}] - {subject}"
        msg["From"] = f"Aarvi Procure Engine <{SENDER_EMAIL}>"
        msg["To"] = recipient_email

        # 🎯 Optional Rich Payment Breakdown Block (Update #4)
        payment_html_block = ""
        if payment_details:
            po_or_claim = payment_details.get("reference_no") or ticket_number
            payee_name = payment_details.get("payee_name") or "N/A"
            amount_paid = float(payment_details.get("amount_paid") or 0.0)
            tds_amount = float(payment_details.get("tds_amount") or 0.0)
            remaining_balance = payment_details.get("remaining_balance")
            utr_no = payment_details.get("utr_no") or "DISBURSED-PENDING-UTR"
            payment_date = payment_details.get("payment_date") or str(today)
            remarks = payment_details.get("remarks") or ""
            receipt_url = payment_details.get("receipt_url") or ""

            tds_row = (
                f'<tr><td style="padding: 6px 0; color: #64748b;">TDS Deducted:</td>'
                f'<td style="padding: 6px 0; text-align: right; font-weight: bold; color: #334155;">₹{tds_amount:,.2f}</td></tr>'
                if tds_amount > 0 else ""
            )
            rem_row = (
                f'<tr><td style="padding: 6px 0; color: #64748b;">Remaining PO Balance:</td>'
                f'<td style="padding: 6px 0; text-align: right; font-weight: bold; color: {"#e11d48" if float(remaining_balance) > 1 else "#0b9c54"};">₹{float(remaining_balance):,.2f}</td></tr>'
                if remaining_balance is not None else ""
            )
            remarks_row = (
                f'<p style="margin: 10px 0 0 0; font-size: 12px; color: #475569; background: #ffffff; padding: 8px 10px; border-radius: 6px; border: 1px solid #e2e8f0;">'
                f'<strong>Accounts Note:</strong> {remarks}</p>'
                if remarks else ""
            )
            receipt_btn = (
                f'<p style="margin: 12px 0 0 0; text-align: right;">'
                f'<a href="{receipt_url}" style="color: #4f46e5; font-size: 12px; font-weight: bold; text-decoration: underline;">View Bank Payment Advice &rarr;</a>'
                f'</p>'
                if receipt_url else ""
            )

            payment_html_block = f"""
            <div style="background-color: #ecfdf5; border: 1px solid #a7f3d0; border-radius: 8px; padding: 16px; margin: 16px 0;">
              <p style="margin: 0 0 10px 0; font-size: 12px; font-weight: bold; text-transform: uppercase; letter-spacing: 0.8px; color: #065f46;">
                Payment Disbursement Summary
              </p>
              <table style="width: 100%; border-collapse: collapse; font-size: 13px;">
                <tr>
                  <td style="padding: 6px 0; color: #64748b;">Order / Claim Ref:</td>
                  <td style="padding: 6px 0; text-align: right; font-weight: bold; color: #1e293b;">{po_or_claim}</td>
                </tr>
                <tr>
                  <td style="padding: 6px 0; color: #64748b;">Vendor / Payee:</td>
                  <td style="padding: 6px 0; text-align: right; font-weight: bold; color: #1e293b;">{payee_name}</td>
                </tr>
                <tr>
                  <td style="padding: 6px 0; color: #64748b;">Amount Disbursed:</td>
                  <td style="padding: 6px 0; text-align: right; font-weight: bold; color: #0b9c54; font-size: 15px;">₹{amount_paid:,.2f}</td>
                </tr>
                {tds_row}
                {rem_row}
                <tr style="border-top: 1px dashed #a7f3d0;">
                  <td style="padding: 8px 0 4px 0; color: #64748b;">UTR / Reference:</td>
                  <td style="padding: 8px 0 4px 0; text-align: right; font-family: monospace; font-weight: bold; color: #2c2a57;">{utr_no}</td>
                </tr>
                <tr>
                  <td style="padding: 4px 0; color: #64748b;">Execution Date:</td>
                  <td style="padding: 4px 0; text-align: right; font-weight: bold; color: #334155;">{payment_date}</td>
                </tr>
              </table>
              {remarks_row}
              {receipt_btn}
            </div>
            """

        html_body = f"""
        <!DOCTYPE html>
        <html>
        <head>
          <style>
            body {{ font-family: Arial, sans-serif; background-color: #f8fafc; margin: 0; padding: 20px; }}
            .container {{ max-width: 600px; background: #ffffff; margin: 0 auto; border-radius: 12px; border: 1px solid #e2e8f0; overflow: hidden; }}
            .header {{ background-color: #2c2a57; color: #ffffff; padding: 20px; text-align: center; }}
            .header h1 {{ margin: 0; font-size: 18px; text-transform: uppercase; letter-spacing: 1px; }}
            .content {{ padding: 24px; color: #334155; line-height: 1.6; }}
            .card {{ background-color: #f8fafc; border: 1px solid #cbd5e1; border-radius: 8px; padding: 16px; margin: 16px 0; }}
            .button {{ display: block; width: 220px; margin: 20px auto; padding: 12px 20px; background-color: #0b9c54; color: #ffffff !important; text-decoration: none; text-align: center; font-weight: bold; border-radius: 8px; font-size: 13px; }}
            .footer {{ background-color: #f1f5f9; padding: 14px; text-align: center; font-size: 11px; color: #94a3b8; }}
          </style>
        </head>
        <body>
          <div class="container">
            <div class="header">
              <h1>Aarvi Encon Procure Hub</h1>
            </div>
            <div class="content">
              <p>Dear <strong>{recipient_name}</strong>,</p>
              <p>{subject}</p>
              
              <div class="card">
                <p style="margin: 4px 0;"><strong>Ticket Ref:</strong> {ticket_number}</p>
                <p style="margin: 4px 0;"><strong>Project:</strong> {project_name}</p>
                <p style="margin: 4px 0;"><strong>Current Status:</strong> <span style="color: #0b9c54; font-weight: bold;">{status}</span></p>
              </div>

              {payment_html_block}

              <a href="{action_link}" class="button">Access Procurement Portal</a>
            </div>
            <div class="footer">
              Aarvi Encon Limited • SCM Automated Notification Gateway
            </div>
          </div>
        </body>
        </html>
        """

        msg.attach(MIMEText(html_body, "html"))

        # Connect to Gmail SMTP using explicit IPv4 socket
        server = smtplib.SMTP(SMTP_SERVER, SMTP_PORT, timeout=15)
        server.starttls()
        server.login(SENDER_EMAIL, SENDER_PASSWORD)
        server.sendmail(SENDER_EMAIL, recipient_email, msg.as_string())
        server.quit()

        email_counter += 1
        logger.info(f"✉️ [EMAIL SENT #{email_counter}/{DAILY_LIMIT}] -> Dispatched to {recipient_email} for Ticket {ticket_number}")

    except Exception as e:
        logger.error(f"❌ [EMAIL FAILED] -> Could not send email to {recipient_email}. Error: {str(e)}")


def send_payment_completion_email(
    recipient_email: str,
    recipient_name: str,
    subject: str,
    ticket_number: str,
    project_name: str,
    status: str,
    payment_details: Dict[str, Any],
    action_link: str = "https://procure.aarviencon.com"
):
    """Convenience wrapper for Update #4 stakeholder payment completion emails."""
    return send_workflow_email(
        recipient_email=recipient_email,
        recipient_name=recipient_name,
        subject=subject,
        ticket_number=ticket_number,
        project_name=project_name,
        status=status,
        action_link=action_link,
        payment_details=payment_details
    )