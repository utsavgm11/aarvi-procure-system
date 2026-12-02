// src/components/ProjectManagerDashboard.jsx
import React, { useState, useEffect, useCallback } from 'react';
import axios from 'axios';
import { 
  CheckSquare, ShieldCheck, ThumbsUp, Inbox, Archive, Clock, 
  Award, MessageSquare, AlertTriangle, FileText, ExternalLink, CheckCircle2, X,
  Receipt, Building2, User, XCircle, Landmark, Wallet, Layers, Calendar
} from 'lucide-react';
import { Card, Input, Button, StatusBadge } from './ui/SharedUI';

const API_BASE_URL = "https://aarvi-procure-system.onrender.com/api";

export default function ProjectManagerDashboard({ currentUser }) {
  const storedSession = localStorage.getItem('aarvi_session') || sessionStorage.getItem('aarvi_session');
  const sessionUser = storedSession ? JSON.parse(storedSession) : {};
  const activeUser = currentUser || sessionUser;

  const [activeTab, setActiveTab] = useState('queue'); // 'queue', 'expenses', 'history'
  const [tickets, setTickets] = useState([]);
  const [historyTickets, setHistoryTickets] = useState([]);
  const [selectedTicket, setSelectedTicket] = useState(null);
  const [items, setItems] = useState([]);
  const [vendorQuotes, setVendorQuotes] = useState([]);
  const [historyLogs, setHistoryLogs] = useState([]);
  
  // 🎯 PO / Proforma Invoice / Milestone Balance Details State
  const [poDetails, setPoDetails] = useState(null);
  const [previewDoc, setPreviewDoc] = useState(null);

  // 🎯 Self-Learning Material Types State
  const [dynamicMaterialTypes, setDynamicMaterialTypes] = useState(['Consumable', 'Asset']);

  // 🎯 Pending Site Expenses (Employee & Vendor) for PM Approval Gate
  const [pendingExpenses, setPendingExpenses] = useState([]);
  const [expenseRemarks, setExpenseRemarks] = useState({});
  const [expenseBillableOverrides, setExpenseBillableOverrides] = useState({});
  const [expenseActionLoading, setExpenseActionLoading] = useState(null);

  // Interactive States
  const [selectedBids, setSelectedBids] = useState({});
  const [remarks, setRemarks] = useState('');
  const [loading, setLoading] = useState(false);
  const [alert, setAlert] = useState(null);

  const currentUserId = activeUser?.id || 5;
  const currentUserName = activeUser?.name || "Project Manager";

  const fetchPMQueue = useCallback(async () => {
    setLoading(true);
    try {
      const res = await axios.get(`${API_BASE_URL}/requisitions/pending-management-approval/${currentUserId}`);
      // Filter out 'Pending PM Vetting' because that is handled in the /vetting tab now
      const commercialTickets = res.data.filter(t => t.status !== 'Pending PM Vetting');
      setTickets(commercialTickets);
      // Fetch dynamic dropdown options
      const typeRes = await axios.get(`${API_BASE_URL}/system/material-types`);
      if (typeRes.data && typeRes.data.length > 0) {
        setDynamicMaterialTypes(typeRes.data);
      }
    } catch (err) { console.error("Error loading PM queue", err); } 
    finally { setLoading(false); }
  }, [currentUserId]);

  const fetchPendingSiteExpenses = useCallback(async () => {
    try {
      const res = await axios.get(`${API_BASE_URL}/expenses/pending-pm/${currentUserId}`);
      const list = Array.isArray(res.data) ? res.data : [];
      setPendingExpenses(list);
      const initialBillable = {};
      list.forEach(exp => {
        initialBillable[exp.id] = !!exp.is_billable_to_client;
      });
      setExpenseBillableOverrides(initialBillable);
    } catch (err) {
      console.error("Error loading pending site expenses for PM", err);
    }
  }, [currentUserId]);

  const fetchPMHistory = useCallback(async () => {
    setLoading(true);
    try {
      const res = await axios.get(`${API_BASE_URL}/requisitions/pm-history/${currentUserId}`);
      setHistoryTickets(res.data);
    } catch (err) { console.error("Error loading PM history", err); } 
    finally { setLoading(false); }
  }, [currentUserId]);

  useEffect(() => {
    let isMounted = true;
    setTimeout(() => {
      if (!isMounted) return;
      fetchPendingSiteExpenses();
      if (activeTab === 'queue') {
        fetchPMQueue();
      } else if (activeTab === 'history') {
        fetchPMHistory();
      }
    }, 0);
    return () => { isMounted = false; };
  }, [activeTab, fetchPMQueue, fetchPMHistory, fetchPendingSiteExpenses]);

  const openTicket = async (ticket) => {
    setSelectedTicket(ticket);
    setSelectedBids({}); 
    setRemarks('');
    setAlert(null);
    setPoDetails(null);
    try {
      const itemsRes = await axios.get(`${API_BASE_URL}/requisitions/${ticket.ticket_number}/items`);
      setItems(itemsRes.data.map(item => ({ 
        ...item, 
        is_reimbursable: item.is_reimbursable || false,
        item_type: item.item_type || 'Consumable'
      })));
      
      const quotesRes = await axios.get(`${API_BASE_URL}/requisitions/${ticket.ticket_number}/quotations`);
      setVendorQuotes(quotesRes.data);
      const histRes = await axios.get(`${API_BASE_URL}/requisitions/${ticket.ticket_number}/history`);
      setHistoryLogs(histRes.data);

      // 🎯 Load PO financial, document & payment history details for both PI and Milestone Balance approvals
      if (ticket.status === 'PI Pending PM Approval' || ticket.status === 'Balance Pending PM Approval') {
        const poRes = await axios.get(`${API_BASE_URL}/requisitions/${ticket.ticket_number}/po`);
        setPoDetails(poRes.data);
      }
    } catch (err) { console.error("Error loading ticket specifications", err); }
  };

  const handlePreviewFile = (url, title) => {
    if (!url) return;
    let fullUrl = url;
    if (url.startsWith('/')) {
      fullUrl = `https://aarvi-procure-system.onrender.com${url}`;
    }
    setPreviewDoc({ url: fullUrl, title });
  };

  const toggleBidSelection = (itemIndex, vendorName) => {
    setSelectedBids(prev => ({ ...prev, [itemIndex]: vendorName }));
  };

  const handleReimbursableToggle = (itemIndex, newValue) => {
    setItems(prevItems => prevItems.map(item => 
      item.item_index === itemIndex ? { ...item, is_reimbursable: newValue } : item
    ));
  };

  const handleItemTypeChange = (itemIndex, newValue) => {
    setItems(prevItems => prevItems.map(item => 
      item.item_index === itemIndex ? { ...item, item_type: newValue } : item
    ));
  };

  const handleCommercialAuthorization = async (actionType) => {
    if (actionType === "Raise Query" && !remarks) {
      setAlert({ type: 'error', message: "Operational remarks are mandatory before raising technical deviations." });
      return;
    }
    if (actionType === "Approve" && Object.keys(selectedBids).length !== items.length) {
      setAlert({ type: 'error', message: "You must explicitly select exactly 1 winning vendor option for every line item." });
      return;
    }
    setLoading(true);
    try {
      await axios.post(`${API_BASE_URL}/requisitions/${selectedTicket.ticket_number}/action`, {
        user_name: currentUserName,
        action: actionType,
        remarks: remarks || "Authorized under PM site budget allowances.",
        selected_bids: actionType === "Approve" ? selectedBids : null,
        items: items 
      });
      
      setAlert({
        type: 'success',
        message: actionType === "Approve" 
          ? "Site budget authorized. Winning supplier bids locked and pushed for final contract printing." 
          : "Query successfully routed down to site coordinators."
      });
      setSelectedTicket(null);
      fetchPMQueue();
    } catch (err) {
      setAlert({ type: 'error', message: "Failed to broadcast authorization response." });
    } finally {
      setLoading(false);
    }
  };

  const handleApprovePI = async () => {
    setLoading(true);
    try {
      await axios.put(`${API_BASE_URL}/requisitions/${selectedTicket.ticket_number}/approve-pi`, {
        user_name: currentUserName,
        remarks: remarks || "Proforma Invoice verified and cleared by PM. Dispatched to Accounts Desk for disbursement."
      });
      setAlert({
        type: 'success',
        message: "Proforma Invoice cleared! Order routed to Accounts Desk for payment processing."
      });
      setSelectedTicket(null);
      fetchPMQueue();
    } catch (err) {
      setAlert({ type: 'error', message: "Failed to process PI approval." });
    } finally {
      setLoading(false);
    }
  };

  // 🎯 UPDATE #2: APPROVE PENDING MILESTONE BALANCE & UNLOCK IN ACCOUNTS DESK
  const handleApproveMilestoneBalance = async () => {
    setLoading(true);
    setAlert(null);
    try {
      await axios.put(`${API_BASE_URL}/requisitions/${selectedTicket.ticket_number}/approve-balance`, {
        user_name: currentUserName,
        remarks: remarks || "Milestone pending balance, documents, and prior payment history verified by PM. Unlocked for Accounts disbursement."
      });
      setAlert({
        type: 'success',
        message: "Pending milestone balance approved! Unlocked in Accounts Desk for final payment release."
      });
      setSelectedTicket(null);
      fetchPMQueue();
    } catch (err) {
      setAlert({ type: 'error', message: "Failed to process milestone balance approval." });
    } finally {
      setLoading(false);
    }
  };

  // 🎯 PM APPROVE / REJECT SITE EXPENSE HANDLER
  const handleSiteExpenseDecision = async (expense, decision) => {
    const pmNote = (expenseRemarks[expense.id] || '').trim();
    if (decision === 'Reject' && !pmNote) {
      setAlert({ type: 'error', message: `Please provide a reason before rejecting ${expense.claim_number}.` });
      return;
    }

    setExpenseActionLoading(expense.id);
    setAlert(null);
    try {
      await axios.put(`${API_BASE_URL}/expenses/${expense.id}/pm-action`, {
        action: decision, // 'Approve' or 'Reject'
        pm_id: currentUserId,
        pm_name: currentUserName,
        pm_remarks: pmNote || (decision === 'Approve' ? 'Approved by Project Manager' : 'Rejected by Project Manager'),
        is_billable_to_client: expenseBillableOverrides[expense.id] ?? expense.is_billable_to_client
      });

      setAlert({
        type: 'success',
        message: decision === 'Approve'
          ? `Expense ${expense.claim_number} approved and forwarded to Accounts Desk for payout.`
          : `Expense ${expense.claim_number} rejected.`
      });

      fetchPendingSiteExpenses();
    } catch (err) {
      setAlert({
        type: 'error',
        message: err.response?.data?.detail || `Failed to ${decision.toLowerCase()} site expense.`
      });
    } finally {
      setExpenseActionLoading(null);
    }
  };

  return (
    <div className="space-y-6 relative pb-10 sm:px-2 md:px-4 lg:px-0">
      
      <datalist id="dynamic-material-types">
        {dynamicMaterialTypes.map((type, idx) => <option key={idx} value={type} />)}
      </datalist>

      {/* 🎯 SMOOTH INLINE DOCUMENT PREVIEW MODAL */}
      {previewDoc && (
        <div 
          className="fixed inset-0 z-[100] bg-slate-900/80 backdrop-blur-sm flex items-center justify-center p-4 sm:p-6 animate-in fade-in duration-200"
          onClick={() => setPreviewDoc(null)}
        >
          <div 
            className="bg-white rounded-2xl shadow-2xl w-full max-w-5xl h-[85vh] flex flex-col overflow-hidden relative"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-[#2c2a57] p-4 text-white flex justify-between items-center shrink-0 z-10">
              <div className="flex items-center gap-2">
                <FileText size={18} className="text-indigo-300" />
                <h3 className="font-extrabold text-sm uppercase tracking-wider">{previewDoc.title}</h3>
              </div>
              <button onClick={() => setPreviewDoc(null)} className="text-slate-300 hover:text-white bg-white/10 p-1.5 rounded-full transition-colors">
                <X size={16} />
              </button>
            </div>
            <div className="flex-1 bg-slate-100 relative overflow-auto custom-scrollbar">
              {previewDoc.url.match(/\.(jpeg|jpg|gif|png)$/i) != null ? (
                <div className="min-h-full flex items-center justify-center p-4">
                  <img src={previewDoc.url} alt={previewDoc.title} className="max-w-full h-auto rounded-lg shadow-sm" />
                </div>
              ) : (
                <iframe 
                  src={previewDoc.url} 
                  className="w-full h-full border-0"
                  title="Document Preview"
                />
              )}
            </div>
          </div>
        </div>
      )}

      {/* HEADER SECTION */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center border-b border-slate-200 pb-5 gap-4">
        <div>
          <h1 className="text-xl md:text-2xl font-extrabold text-[#2c2a57] tracking-tight">PM Commercial Clearance</h1>
          <p className="text-xs md:text-sm text-slate-500 font-medium">Evaluate supplier matrices, verify Proforma / Milestone Balance packets, and approve site expenses</p>
        </div>
        <div className="flex flex-wrap gap-1.5 bg-slate-100 p-1 rounded-xl border border-slate-200 w-full md:w-auto">
          <Button variant={activeTab === 'queue' ? 'primary' : 'ghost'} onClick={() => { setActiveTab('queue'); setSelectedTicket(null); }} className="text-xs py-1.5 flex-1 md:flex-none flex items-center justify-center gap-1.5 whitespace-nowrap">
            <Inbox size={14} /> <span>Approval Queue ({tickets.length})</span>
          </Button>
          <Button variant={activeTab === 'expenses' ? 'primary' : 'ghost'} onClick={() => { setActiveTab('expenses'); setSelectedTicket(null); }} className="text-xs py-1.5 flex-1 md:flex-none flex items-center justify-center gap-1.5 whitespace-nowrap">
            <Receipt size={14} /> 
            <span>
              Site Expenses {pendingExpenses.length > 0 && <span className="ml-1 bg-amber-500 text-white px-1.5 py-0.5 rounded-full text-[9px]">{pendingExpenses.length}</span>}
            </span>
          </Button>
          <Button variant={activeTab === 'history' ? 'primary' : 'ghost'} onClick={() => { setActiveTab('history'); setSelectedTicket(null); }} className="text-xs py-1.5 flex-1 md:flex-none flex items-center justify-center gap-1.5 whitespace-nowrap">
            <Archive size={14} /> <span>PM Authorization Ledger</span>
          </Button>
        </div>
      </div>

      {alert && (
        <div className={`p-4 rounded-xl flex items-center space-x-3 border ${alert.type === 'success' ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-rose-50 border-rose-200 text-rose-800'}`}>
          <CheckSquare size={18} className="flex-shrink-0" /> <span className="font-semibold text-xs md:text-sm">{alert.message}</span>
        </div>
      )}

      {/* VIEW 1: COMMERCIAL / PI / MILESTONE BALANCE APPROVAL QUEUE */}
      {activeTab === 'queue' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 max-w-[1500px]">
          
          {/* QUEUE LIST */}
          <div className="xl:col-span-3 space-y-3">
            <h2 className="text-xs font-bold text-slate-400 uppercase tracking-widest px-1">Pending Budget Clearance</h2>
            {tickets.length === 0 ? (
              <Card className="p-6 text-center text-slate-400 border-dashed border-2 bg-white text-sm">Clear queue. No sites waiting for PM operational sign-off.</Card>
            ) : (
              tickets.map(t => {
                const isBalanceGate = t.status === 'Balance Pending PM Approval';
                return (
                  <div
                    key={t.ticket_number}
                    onClick={() => openTicket(t)}
                    className={`p-4 rounded-xl border cursor-pointer transition-all ${
                      selectedTicket?.ticket_number === t.ticket_number
                        ? 'bg-indigo-50/40 border-[#2c2a57] shadow-xs'
                        : 'bg-white border-slate-200 hover:border-slate-300'
                    } ${isBalanceGate ? 'border-l-4 border-l-amber-500' : ''}`}
                  >
                    <div className="flex justify-between items-center mb-1 gap-2">
                      <span className="font-mono text-[#2c2a57] font-black text-sm">{t.ticket_number}</span>
                      <StatusBadge status={t.status} />
                    </div>
                    <p className="text-xs font-semibold text-slate-600 truncate">{t.project_name}</p>
                    <p className="text-[9px] text-slate-400 font-mono mt-1">Project Code: {t.project_code}</p>
                  </div>
                );
              })
            )}
          </div>

          <div className="xl:col-span-9">
            {selectedTicket ? (
              <div className="space-y-6">
                <Card className="p-4 bg-slate-50 border-slate-200 flex justify-between items-center">
                  <div className="flex items-center space-x-3">
                    <div className="bg-[#2c2a57]/10 p-2 rounded-lg text-[#2c2a57]">
                      <ShieldCheck size={18} />
                    </div>
                    <div>
                      <h3 className="font-bold text-[#2c2a57] text-sm uppercase tracking-wider">
                        {selectedTicket.status === 'Balance Pending PM Approval'
                          ? 'Milestone Pending Balance & Payment History Sign-Off'
                          : selectedTicket.status === 'PI Pending PM Approval'
                          ? 'Proforma Invoice Financial Sign-Off'
                          : 'PM Commercial Valuation & Billing Checks'}
                      </h3>
                      <p className="text-xs text-slate-500 font-mono mt-0.5">
                        {selectedTicket.ticket_number} • {selectedTicket.project_code} — {selectedTicket.project_name}
                      </p>
                    </div>
                  </div>
                </Card>

                {/* ======================================================== */}
                {/* 🎯 MODE A1: MILESTONE PENDING BALANCE PM APPROVAL CARD   */}
                {/* ======================================================== */}
                {selectedTicket.status === 'Balance Pending PM Approval' ? (
                  <Card className="p-6 space-y-6 bg-white border-amber-200 shadow-sm border-t-4 border-t-amber-500">
                    <div className="border-b border-slate-200 pb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <span className="text-[10px] font-black uppercase tracking-widest text-amber-800 bg-amber-100 border border-amber-200 px-2.5 py-1 rounded">
                          Action Required: Approve Pending Milestone Balance
                        </span>
                        <h3 className="text-base font-extrabold text-[#2c2a57] mt-2 flex items-center gap-2 flex-wrap">
                          <span>PO {poDetails?.po_number || 'N/A'} — Remaining Balance Release</span>
                          {poDetails?.arc_number && (
                            <span className="text-[10px] font-black uppercase bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded flex items-center gap-1">
                              <Layers size={11} /> {poDetails.arc_number}
                            </span>
                          )}
                        </h3>
                        <p className="text-xs text-slate-500 mt-0.5">
                          Verify prior advance payment history, payment terms deadline, and attached documents. Accounts cannot disburse the remaining balance until you approve.
                        </p>
                      </div>
                      {poDetails?.balance_due_date && (
                        <div className="bg-rose-50 border border-rose-200 px-3.5 py-2 rounded-xl text-left sm:text-right shrink-0">
                          <span className="text-[9px] font-bold uppercase text-rose-500 block">Clause Due Date</span>
                          <span className="font-mono font-black text-rose-700 text-sm flex items-center sm:justify-end gap-1 mt-0.5">
                            <Calendar size={13} /> {poDetails.balance_due_date}
                          </span>
                        </div>
                      )}
                    </div>

                    {/* FINANCIAL SUMMARY STRIP */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                      <div className="bg-slate-50 p-4 rounded-xl border border-slate-200">
                        <span className="text-[10px] font-bold text-slate-400 uppercase block">Total PO Value</span>
                        <span className="font-mono font-black text-slate-900 text-lg mt-0.5 block">
                          ₹{Number(poDetails?.grand_total || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                        </span>
                        <span className="text-[10px] font-semibold text-indigo-600 mt-1 block">
                          Terms: {poDetails?.invoice_duration || 'Milestone Split Terms'}
                        </span>
                      </div>

                      <div className="bg-emerald-50/60 p-4 rounded-xl border border-emerald-200">
                        <span className="text-[10px] font-bold text-emerald-700 uppercase block">Already Paid (Advance)</span>
                        <span className="font-mono font-black text-emerald-800 text-lg mt-0.5 block">
                          ₹{Number(poDetails?.disbursed_amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                        </span>
                        <span className="text-[10px] font-mono text-emerald-700 mt-1 block truncate">
                          UTR: {poDetails?.utr_no || 'Recorded'} ({poDetails?.payment_date || 'N/A'})
                        </span>
                      </div>

                      <div className="bg-amber-50/70 p-4 rounded-xl border border-amber-300">
                        <span className="text-[10px] font-bold text-amber-800 uppercase block">Pending Balance Requested</span>
                        <span className="font-mono font-black text-rose-600 text-lg mt-0.5 block">
                          ₹{Number(poDetails?.remaining_balance || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                        </span>
                        <span className="text-[10px] font-bold text-amber-800 mt-1 block">
                          Unlocks in Accounts upon Approval
                        </span>
                      </div>
                    </div>

                    {/* PURCHASE ESCALATION NOTES & LINE ITEMS */}
                    {poDetails?.balance_remarks && (
                      <div className="bg-indigo-50/50 border border-indigo-200 p-3.5 rounded-xl text-xs">
                        <span className="text-[10px] font-black uppercase text-indigo-600 block mb-1">Purchase Department Packet Notes:</span>
                        <p className="font-semibold text-slate-800">{poDetails.balance_remarks}</p>
                      </div>
                    )}

                    {/* COMPLETE DOCUMENT & PAYMENT PROOF VAULT */}
                    <div className="space-y-2">
                      <span className="text-[10px] font-black uppercase text-slate-400 tracking-widest block">
                        Attached Contract, Invoice & Prior Payment Proofs
                      </span>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                        {poDetails?.signed_po_url && (
                          <button
                            type="button"
                            onClick={() => handlePreviewFile(poDetails.signed_po_url, `Signed PO — ${poDetails.po_number}`)}
                            className="p-3 bg-white hover:bg-indigo-50 border border-indigo-200 rounded-xl flex items-center justify-between text-xs font-bold text-indigo-700 transition-colors cursor-pointer"
                          >
                            <span className="flex items-center gap-1.5"><FileText size={15} /> Signed PO</span>
                            <ExternalLink size={13} />
                          </button>
                        )}
                        {poDetails?.proforma_invoice_url && (
                          <button
                            type="button"
                            onClick={() => handlePreviewFile(poDetails.proforma_invoice_url, `Proforma Inv #${poDetails.invoice_no || ''}`)}
                            className="p-3 bg-white hover:bg-amber-50 border border-amber-200 rounded-xl flex items-center justify-between text-xs font-bold text-amber-800 transition-colors cursor-pointer"
                          >
                            <span className="flex items-center gap-1.5"><FileText size={15} /> Proforma Inv</span>
                            <ExternalLink size={13} />
                          </button>
                        )}
                        {poDetails?.payment_advice_url && (
                          <button
                            type="button"
                            onClick={() => handlePreviewFile(poDetails.payment_advice_url, `Advance Bank Advice — ${poDetails.utr_no || ''}`)}
                            className="p-3 bg-white hover:bg-emerald-50 border border-emerald-200 rounded-xl flex items-center justify-between text-xs font-bold text-emerald-700 transition-colors cursor-pointer"
                          >
                            <span className="flex items-center gap-1.5"><Wallet size={15} /> Advance Receipt</span>
                            <ExternalLink size={13} />
                          </button>
                        )}
                        {poDetails?.tax_invoice_url && (
                          <button
                            type="button"
                            onClick={() => handlePreviewFile(poDetails.tax_invoice_url, `Final / Balance Invoice #${poDetails.tax_invoice_no || ''}`)}
                            className="p-3 bg-white hover:bg-cyan-50 border border-cyan-200 rounded-xl flex items-center justify-between text-xs font-bold text-cyan-800 transition-colors cursor-pointer"
                          >
                            <span className="flex items-center gap-1.5"><Receipt size={15} /> Balance / Tax Inv</span>
                            <ExternalLink size={13} />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* PRIOR PAYMENT & AUDIT HISTORY */}
                    <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 space-y-2">
                      <span className="text-[10px] font-black uppercase text-slate-500 tracking-wider flex items-center gap-1.5">
                        <Landmark size={13} className="text-[#2c2a57]" /> Prior Payment & Escalation Trail
                      </span>
                      <div className="space-y-2 max-h-44 overflow-y-auto pr-1 custom-scrollbar">
                        {historyLogs
                          .filter(l => l.action_taken.includes("Disbursement") || l.action_taken.includes("Balance") || l.action_taken.includes("Invoice"))
                          .map((log, idx) => (
                            <div key={idx} className="bg-white p-2.5 rounded-lg border border-slate-200 text-xs">
                              <div className="flex justify-between text-[10px] font-bold text-slate-500 mb-0.5">
                                <span className="text-[#2c2a57]">{log.action_taken} ({log.user_name})</span>
                                <span className="font-mono">{log.timestamp}</span>
                              </div>
                              <p className="text-slate-700 font-medium">{(log.remarks || '').split(' | Proof')[0]}</p>
                            </div>
                          ))}
                      </div>
                    </div>

                    {/* PM DECISION CONTROLS */}
                    <div className="pt-4 border-t border-slate-200 space-y-4">
                      <Input 
                        label="PM Balance Clearance Instructions (Sent to Accounts)" 
                        value={remarks} 
                        onChange={e => setRemarks(e.target.value)} 
                        placeholder="e.g. Verified 50% advance payment history and commercial terms. Approved to release remaining 50% balance..." 
                      />
                      
                      <div className="flex flex-col sm:flex-row justify-end gap-3">
                        <Button variant="danger" onClick={() => handleCommercialAuthorization("Raise Query")} disabled={loading} className="text-xs py-2">
                          <span>Hold / Flag Query</span>
                        </Button>
                        <Button variant="success" onClick={handleApproveMilestoneBalance} disabled={loading} className="text-xs py-2 shadow-sm bg-[#0b9c54] hover:bg-emerald-600">
                          <CheckCircle2 size={16} /> <span>Approve Balance & Unlock in Accounts</span>
                        </Button>
                      </div>
                    </div>
                  </Card>

                ) : selectedTicket.status === 'PI Pending PM Approval' ? (
                  /* ======================================================== */
                  /* 🎯 MODE A2: PROFORMA INVOICE (PI) PM APPROVAL CARD       */
                  /* ======================================================== */
                  <Card className="p-6 space-y-6 bg-white border-slate-200 shadow-sm">
                    <div className="border-b border-slate-200 pb-4">
                      <span className="text-[10px] font-black uppercase tracking-widest text-indigo-600 bg-indigo-50 px-2 py-1 rounded">
                        Action Required: Verify Vendor Proforma Invoice
                      </span>
                      <h3 className="text-base font-extrabold text-[#2c2a57] mt-2 flex items-center gap-2">
                        <span>Vendor Proforma Invoice Clearance Stage</span>
                        {poDetails?.arc_number && (
                          <span className="text-[10px] font-black uppercase bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded">
                            {poDetails.arc_number}
                          </span>
                        )}
                      </h3>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Review the vendor's submitted invoice parameters and attached PDF before dispatching to the Accounts team for payment release.
                      </p>
                    </div>
                    
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-4 bg-slate-50 p-4 rounded-xl border border-slate-200 text-xs">
                      <div>
                        <span className="text-[10px] font-bold text-slate-400 uppercase block">Invoice No:</span>
                        <span className="font-mono font-black text-slate-800 text-sm">{poDetails?.invoice_no || 'N/A'}</span>
                      </div>
                      <div>
                        <span className="text-[10px] font-bold text-slate-400 uppercase block">Invoice Date:</span>
                        <span className="font-mono font-bold text-slate-700">{poDetails?.invoice_date || 'N/A'}</span>
                      </div>
                      <div>
                        <span className="text-[10px] font-bold text-slate-400 uppercase block">Payment Terms:</span>
                        <span className="font-bold text-slate-700">{poDetails?.invoice_duration || '-'}</span>
                      </div>
                      <div>
                        <span className="text-[10px] font-bold text-slate-400 uppercase block">Purchase Remarks:</span>
                        <span className="font-medium text-slate-700">{poDetails?.invoice_remark || 'None'}</span>
                      </div>
                    </div>

                    <div className="p-4 bg-indigo-50/40 border border-indigo-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-center space-x-3">
                        <FileText size={24} className="text-indigo-600 shrink-0" />
                        <div>
                          <p className="text-xs font-bold text-[#2c2a57]">Vendor Proforma / Call-Off Invoice Document</p>
                          <p className="text-[10px] text-slate-500 font-mono">
                            {poDetails?.proforma_invoice_url ? poDetails.proforma_invoice_url.split('/').pop() : 'No file attached'}
                          </p>
                        </div>
                      </div>
                      {poDetails?.proforma_invoice_url ? (
                        <button 
                          onClick={() => handlePreviewFile(poDetails.proforma_invoice_url, `Proforma Invoice #${poDetails.invoice_no}`)}
                          className="flex items-center justify-center space-x-1.5 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs rounded-lg transition-colors shadow-xs cursor-pointer"
                        >
                          <span>Preview PI PDF</span>
                          <ExternalLink size={14} />
                        </button>
                      ) : (
                        <span className="text-xs font-bold text-rose-500 italic bg-rose-50 px-3 py-1 rounded border border-rose-200">
                          Attachment Missing
                        </span>
                      )}
                    </div>

                    <div className="pt-4 border-t border-slate-200 space-y-4">
                      <Input 
                        label="PM Approval Notes / Account Disbursement Instructions" 
                        value={remarks} 
                        onChange={e => setRemarks(e.target.value)} 
                        placeholder="e.g. Cleared for 50% advance payment as per PO terms..." 
                      />
                      
                      <div className="flex flex-col sm:flex-row justify-end gap-3">
                        <Button variant="danger" onClick={() => handleCommercialAuthorization("Raise Query")} disabled={loading} className="text-xs py-2">
                          <span>Reject & Flag Query</span>
                        </Button>
                        <Button variant="success" onClick={handleApprovePI} disabled={loading} className="text-xs py-2 shadow-sm bg-[#0b9c54] hover:bg-emerald-600">
                          <CheckCircle2 size={16} /> <span>Approve PI & Route to Accounts</span>
                        </Button>
                      </div>
                    </div>
                  </Card>
                ) : (
                  /* ======================================================== */
                  /* 🎯 MODE B: EXISTING BIDDING SELECTION MATRIX              */
                  /* ======================================================== */
                  <Card>
                    <div className="p-4 bg-slate-50/50 border-b border-slate-200 text-xs font-bold text-[#2c2a57] uppercase tracking-wider flex flex-col sm:flex-row justify-between sm:items-center gap-2">
                      <span>Line Material Quantities & Quotation Framework</span>
                      <span className="text-[10px] text-indigo-600 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded font-bold animate-pulse w-max">Click card option below to choose winner</span>
                    </div>
                    
                    <div className="p-4 space-y-6 divide-y divide-slate-100">
                      {items.map(item => {
                        const itemBids = vendorQuotes.filter(q => q.item_index === item.item_index);
                        return (
                          <div key={item.item_index} className="pt-4 first:pt-0 space-y-3">
                            <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-2 border-b border-slate-100 pb-2">
                              <div>
                                <h4 className="text-sm font-bold text-[#2c2a57]">{item.item_index}. {item.product_description}</h4>
                                <span className="text-[10px] text-slate-400 font-medium block mt-0.5">Site Justification: <span className="italic text-slate-600 font-semibold">{item.purpose}</span></span>
                              </div>
                              
                              <div className="flex flex-wrap items-center bg-slate-50 border border-slate-200 p-1.5 rounded-lg gap-2">
                                <div className="flex items-center border-r border-slate-200 pr-2">
                                  <span className="text-[10px] font-bold text-slate-500 uppercase mr-2 ml-1">Type:</span>
                                  <input 
                                    list="dynamic-material-types"
                                    value={item.item_type || ''}
                                    onChange={(e) => handleItemTypeChange(item.item_index, e.target.value)}
                                    placeholder="Type/Select"
                                    className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded border outline-none bg-white text-slate-700 border-slate-300 focus:border-[#2c2a57] transition-colors w-24"
                                  />
                                </div>
                                <div className="flex items-center">
                                  <span className="text-[10px] font-bold text-slate-500 uppercase mr-3 ml-1">Client Billed Expense?</span>
                                  <label className="flex items-center justify-center cursor-pointer mr-1">
                                    <div className={`w-10 h-5 rounded-full p-0.5 transition-colors ${item.is_reimbursable ? 'bg-emerald-500' : 'bg-slate-300'}`}>
                                      <div className={`bg-white w-4 h-4 rounded-full shadow-sm transform transition-transform ${item.is_reimbursable ? 'translate-x-5' : 'translate-x-0'}`} />
                                    </div>
                                    <input 
                                      type="checkbox" 
                                      className="hidden" 
                                      checked={item.is_reimbursable || false} 
                                      onChange={(e) => handleReimbursableToggle(item.item_index, e.target.checked)} 
                                    />
                                  </label>
                                </div>
                              </div>
                            </div>
                            
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                              {itemBids.map((bid, bIdx) => {
                                const isChosen = selectedBids[item.item_index] === bid.vendor_name;
                                return (
                                  <div 
                                    key={bIdx} 
                                    onClick={() => toggleBidSelection(item.item_index, bid.vendor_name)}
                                    className={`p-3 rounded-xl border cursor-pointer transition-all flex flex-col justify-between relative overflow-hidden ${
                                      isChosen 
                                        ? 'border-[#0b9c54] bg-emerald-50/40 ring-1 ring-[#0b9c54] shadow-md transform scale-[1.01]' 
                                        : 'border-slate-200 bg-white hover:border-slate-300 hover:shadow-xs'
                                    }`}
                                  >
                                    {isChosen && (
                                      <div className="absolute top-0 right-0 bg-[#0b9c54] text-white p-1 rounded-bl-lg">
                                        <Award size={12} />
                                      </div>
                                    )}
                                    <div>
                                      <span className={`text-[9px] font-black uppercase tracking-wider block mb-1 ${isChosen ? 'text-[#0b9c54]' : 'text-slate-400'}`}>
                                        Bid {bIdx + 1} {isChosen && '• SELECTED'}
                                      </span>
                                      <span className="text-xs font-bold text-slate-800 truncate block">{bid.vendor_name}</span>
                                      {bid.payment_terms && (
                                        <span className="text-[9px] font-bold text-indigo-700 bg-indigo-50 border border-indigo-100 px-1.5 py-0.5 rounded inline-block mt-1">
                                          Terms: {bid.payment_terms}
                                        </span>
                                      )}
                                      {bid.special_terms && <span className="text-[9px] font-medium text-slate-500 italic block mt-1 line-clamp-2">Clauses: {bid.special_terms}</span>}
                                      
                                      {bid.quality_remarks && (
                                        <div className="mt-2 bg-amber-50/50 border border-amber-100 p-1.5 rounded-md">
                                          <span className="text-[9px] font-bold text-amber-700 block uppercase mb-0.5">Tech Specs / QA:</span>
                                          <span className="text-[10px] font-medium text-slate-700 italic line-clamp-2 leading-tight">{bid.quality_remarks}</span>
                                        </div>
                                      )}
                                    </div>
                                    <div className="mt-3 flex justify-between items-baseline border-t border-slate-100 pt-2">
                                      <span className="text-xs font-black text-[#0b9c54]">₹{bid.total_amount.toLocaleString('en-IN')}</span>
                                      <span className="text-[9px] font-bold text-slate-400">{bid.time_of_delivery}</span>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    
                    <div className="p-4 border-t border-slate-200 bg-slate-50 space-y-4">
                      <Input label="PM Directives & Comments" value={remarks} onChange={e => setRemarks(e.target.value)} placeholder="Add any site instructions for purchase department..." />
                      <div className="flex flex-col sm:flex-row justify-end gap-2 pt-1">
                        <Button variant="danger" onClick={() => handleCommercialAuthorization("Raise Query")} disabled={loading} className="text-xs py-2">
                          <span>Flag Technical Query</span>
                        </Button>
                        <Button variant="success" onClick={() => handleCommercialAuthorization("Approve")} disabled={loading} className="text-xs py-2 shadow-sm">
                          <ThumbsUp size={14} /> <span>Approve Budget Allocation</span>
                        </Button>
                      </div>
                    </div>
                  </Card>
                )}

                {historyLogs.length > 0 && (
                  <Card className="p-4 space-y-4">
                    <div className="flex items-center space-x-2 text-slate-500 font-bold text-xs uppercase tracking-wider"><MessageSquare size={14} /><span>Negotiation Audit Log</span></div>
                    <div className="space-y-2.5 max-h-48 overflow-y-auto pr-1">
                      {historyLogs.map((log, lIdx) => (
                        <div key={lIdx} className="p-3 rounded-lg bg-slate-50 border border-slate-100 flex flex-col space-y-1">
                          <div className="flex justify-between items-center text-[10px] font-bold"><span className="text-[#2c2a57]">{log.user_name}</span><span className="text-slate-400 font-mono">{log.timestamp}</span></div>
                          <p className="text-[11px] text-slate-400 font-mono italic">Action: {log.action_taken}</p>
                          {log.remarks && <p className="text-xs text-slate-700 font-medium bg-white p-2 rounded-md border border-slate-200 mt-1">{log.remarks}</p>}
                        </div>
                      ))}
                    </div>
                  </Card>
                )}
              </div>
            ) : (
              <div className="h-64 border border-dashed border-slate-300 rounded-xl bg-white flex flex-col items-center justify-center text-slate-400 text-sm p-6 text-center">
                <span className="text-3xl mb-2">🏢</span>
                <h3 className="text-sm font-bold text-[#2c2a57] uppercase tracking-wider">PM Review Stream Idle</h3>
                <p className="max-w-xs mt-1 text-xs text-slate-500">Select a project's materials folder to evaluate supplier cost matrices, approve Proforma Invoices, or clear Milestone Balances.</p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 🎯 VIEW 2: SITE EXPENSES APPROVAL GATE (EMPLOYEE & VENDOR) */}
      {activeTab === 'expenses' && (
        <div className="space-y-6 animate-in fade-in duration-300">
          <div className="bg-indigo-50/70 border border-indigo-200 p-4 rounded-xl flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2">
            <div>
              <h2 className="font-black text-[#2c2a57] flex items-center gap-2 text-sm md:text-base">
                <Receipt size={18} className="text-indigo-600" /> Site Employee & Vendor Expenses Pending PM Approval
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">
                Verify site bills, confirm client-billable status, and approve to release items to the Accounts Desk for disbursement.
              </p>
            </div>
            <span className="text-xs font-bold text-indigo-900 bg-indigo-200/60 px-3 py-1 rounded-lg shrink-0">
              {pendingExpenses.length} Pending
            </span>
          </div>

          {pendingExpenses.length === 0 ? (
            <Card className="p-12 text-center text-slate-400 border-dashed border-2 bg-white text-sm">
              No site employee or vendor expense claims awaiting your approval.
            </Card>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
              {pendingExpenses.map(exp => {
                const isVendor = exp.expense_type === 'Vendor' || (exp.emp_code && String(exp.emp_code).startsWith('VND-'));
                const isBillable = expenseBillableOverrides[exp.id] ?? exp.is_billable_to_client;

                return (
                  <Card key={exp.id} className="p-0 overflow-hidden border-slate-200 shadow-sm flex flex-col justify-between bg-white">
                    <div>
                      <div className={`p-3 border-b flex justify-between items-center ${isVendor ? 'bg-slate-900 text-white border-slate-800' : 'bg-slate-50 text-[#2c2a57] border-slate-100'}`}>
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-black text-xs">{exp.claim_number}</span>
                          <span className={`text-[9px] font-black uppercase px-2 py-0.5 rounded flex items-center gap-1 ${isVendor ? 'bg-emerald-500 text-white' : 'bg-indigo-100 text-indigo-700'}`}>
                            {isVendor ? <Building2 size={10} /> : <User size={10} />}
                            {isVendor ? 'Vendor' : 'Employee'}
                          </span>
                        </div>
                        <span className={`text-[9px] font-bold uppercase px-2 py-0.5 rounded ${isVendor ? 'bg-white/10 text-slate-200' : 'bg-white border border-slate-200 text-slate-600'}`}>
                          {exp.expense_category}
                        </span>
                      </div>

                      <div className="p-4 space-y-3 text-xs">
                        <div>
                          <span className="text-[9px] font-bold uppercase text-slate-400 block">Project</span>
                          <p className="font-black text-[#2c2a57] text-sm">
                            {exp.project_code} {exp.project_name ? `— ${exp.project_name}` : ''}
                          </p>
                        </div>

                        {isVendor ? (
                          <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-200 space-y-1">
                            <p className="font-bold text-slate-800">Vendor: {exp.vendor_name || exp.emp_name}</p>
                            <p className="font-mono text-[11px] text-slate-500">
                              Bill / Inv No: {exp.vendor_invoice_no || String(exp.emp_code || '').replace('VND-', '') || 'N/A'}
                            </p>
                          </div>
                        ) : (
                          <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-200">
                            <p className="font-bold text-slate-800">Employee: {exp.emp_name} ({exp.emp_code})</p>
                          </div>
                        )}

                        <div className="bg-indigo-50/40 p-3 rounded-lg border border-indigo-100 flex justify-between items-center">
                          <div>
                            <span className="text-[9px] font-bold uppercase text-slate-400 block">Claimed Amount</span>
                            <span className="font-mono font-black text-slate-900 text-base">
                              ₹{Number(exp.total_amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                            </span>
                          </div>
                          {exp.receipt_url && (
                            <button
                              type="button"
                              onClick={() => handlePreviewFile(exp.receipt_url, `Receipt — ${exp.claim_number}`)}
                              className="text-[10px] font-bold text-indigo-700 bg-white hover:bg-indigo-50 border border-indigo-200 px-2.5 py-1.5 rounded-lg flex items-center gap-1 shadow-3xs"
                            >
                              <ExternalLink size={12} /> View Receipt
                            </button>
                          )}
                        </div>

                        {exp.remarks && (
                          <p className="text-[11px] text-slate-600 italic bg-slate-50 p-2 rounded border border-slate-100">
                            "{exp.remarks}"
                          </p>
                        )}

                        {/* PM Client Billability Toggle */}
                        <label className="flex items-center justify-between bg-amber-50/60 border border-amber-200 px-3 py-2 rounded-lg cursor-pointer">
                          <div>
                            <span className="text-[10px] font-black uppercase text-amber-800 block">Client Billable (Reimbursable)?</span>
                            <span className="text-[10px] font-semibold text-slate-600">
                              {isBillable ? 'Yes — Track in Invoice & Recovery' : 'No — Internal Company Cost'}
                            </span>
                          </div>
                          <input
                            type="checkbox"
                            checked={isBillable}
                            onChange={(e) => setExpenseBillableOverrides(prev => ({ ...prev, [exp.id]: e.target.checked }))}
                            className="h-4 w-4 accent-[#0b9c54] cursor-pointer"
                          />
                        </label>

                        <p className="text-[10px] text-slate-400 font-mono">Raised on: {exp.created_at}</p>
                      </div>
                    </div>

                    <div className="p-4 bg-slate-50 border-t border-slate-100 space-y-2.5">
                      <input
                        type="text"
                        placeholder="PM approval note or rejection reason..."
                        value={expenseRemarks[exp.id] || ''}
                        onChange={(e) => setExpenseRemarks(prev => ({ ...prev, [exp.id]: e.target.value }))}
                        className="w-full text-xs px-3 py-2 border border-slate-200 rounded-lg bg-white outline-none focus:border-[#2c2a57]"
                      />
                      <div className="grid grid-cols-2 gap-2">
                        <Button
                          variant="danger"
                          disabled={expenseActionLoading === exp.id}
                          onClick={() => handleSiteExpenseDecision(exp, 'Reject')}
                          className="text-xs py-2 flex items-center justify-center gap-1"
                        >
                          <XCircle size={13} /> Reject
                        </Button>
                        <Button
                          variant="success"
                          disabled={expenseActionLoading === exp.id}
                          onClick={() => handleSiteExpenseDecision(exp, 'Approve')}
                          className="text-xs py-2 bg-[#0b9c54] hover:bg-emerald-600 flex items-center justify-center gap-1"
                        >
                          <CheckCircle2 size={13} /> Approve
                        </Button>
                      </div>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* VIEW 3: PM HISTORY LEDGER */}
      {activeTab === 'history' && (
        <Card className="p-5 max-w-5xl">
          <div className="flex items-center space-x-2 mb-6">
            <Clock className="text-[#0b9c54]" size={18} />
            <h2 className="text-sm font-bold text-[#2c2a57] uppercase tracking-wider">PM Authorization Ledger</h2>
          </div>
          {historyTickets.length === 0 ? (
            <div className="h-48 flex flex-col justify-center items-center text-slate-400 border-2 border-dashed border-slate-200 rounded-xl bg-white text-sm">
              <p>No processed PM clearances found.</p>
            </div>
          ) : (
            <div className="space-y-3">
              {historyTickets.map((ticket, i) => (
                <div key={i} className="flex flex-col sm:flex-row sm:items-center justify-between p-4 bg-white border border-slate-200 rounded-xl gap-3">
                  <div>
                    <div className="flex items-center space-x-3 mb-1">
                      <span className="font-mono text-[#2c2a57] font-black text-sm">{ticket.ticket_number}</span>
                      <span className="text-[10px] font-bold text-slate-400 bg-slate-100 px-2 py-0.5 rounded border border-slate-200 uppercase tracking-tight">Cost Center: {ticket.project_code}</span>
                    </div>
                    <p className="text-xs font-bold text-slate-600">{ticket.project_name}</p>
                    <div className="flex items-center space-x-1.5 mt-2 text-[10px] font-mono text-slate-500 bg-slate-50 px-2 py-1 rounded w-max border border-slate-100">
                      <Clock size={10} className="text-[#0b9c54]" />
                      <span>Approved On: <strong className="text-slate-700">{ticket.approval_date || "Date Unavailable"}</strong></span>
                    </div>
                  </div>
                  <div className="flex sm:justify-end">
                    <StatusBadge status={ticket.status} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}
    </div>
  );
}