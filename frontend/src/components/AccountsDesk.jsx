// src/components/AccountsDesk.jsx
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import axios from 'axios';
import { 
  Landmark, Search, Calendar, FileText, UploadCloud, CheckCircle2, 
  Clock, ExternalLink, Paperclip, ShieldCheck, ArrowRight, X, Building2,
  Filter, CheckSquare, Download, Wallet, AlertCircle, Printer, ChevronDown, ChevronUp,
  DollarSign, Calculator, AlertOctagon, Repeat, Receipt, Send, User, Layers, Lock
} from 'lucide-react';
import { Card, Button, StatusBadge, Input } from './ui/SharedUI';
// Assets for System PO Rendering
import aarviLogo from '../assets/logo.png';
import Letterhead from '../assets/letter_head.jpg';

const API_BASE_URL = "https://aarvi-procure-system.onrender.com/api";

export default function AccountsDesk({ currentUser }) {
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [projectFilter, setProjectFilter] = useState('ALL');
  const [pmFilter, setPmFilter] = useState('ALL');
  const [registeredProjects, setRegisteredProjects] = useState([]);
  const [activeTab, setActiveTab] = useState('pending'); // 'pending', 'history', or 'employee_claims'
  const [selectedPo, setSelectedPo] = useState(null);
  
  // Payment Ledger Expansion State
  const [expandedRows, setExpandedRows] = useState({});
  const [rowLogs, setRowLogs] = useState({});

  // Modals State
  const [previewDoc, setPreviewDoc] = useState(null); 
  const [selectedSystemPo, setSelectedSystemPo] = useState(null); 
  const [poItems, setPoItems] = useState([]);

  // Form States
  const [utrNo, setUtrNo] = useState('');
  const [paymentDate, setPaymentDate] = useState('');
  const [paymentRemark, setPaymentRemark] = useState('');
  const [disbursedAmount, setDisbursedAmount] = useState(0);
  const [tdsAmount, setTdsAmount] = useState(''); 
  const [paymentFile, setPaymentFile] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [alert, setAlert] = useState(null);

  // 🎯 PM-Approved Site Expense Claims (Employee & Vendor) for Accounts Payout
  const [pendingClaims, setPendingClaims] = useState([]);
  const [claimUtrForms, setClaimUtrForms] = useState({});
  const [claimSubmitting, setClaimSubmitting] = useState(false);

  const fetchAccountsOrders = useCallback(async () => {
    setLoading(true);
    try {
      const res = await axios.get(`${API_BASE_URL}/accounts/pending-disbursement`);
      setOrders(Array.isArray(res.data) ? res.data : []);
    } catch (err) {
      console.error("Error fetching Accounts queue", err);
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchPendingClaims = useCallback(async () => {
    try {
      const res = await axios.get(`${API_BASE_URL}/expenses/pending-accounts`);
      setPendingClaims(Array.isArray(res.data) ? res.data : []);
    } catch (err) {
      console.error("Error fetching site claims in Accounts Desk", err);
    }
  }, []);

  const fetchProjectsDirectory = useCallback(async () => {
    try {
      const res = await axios.get(`${API_BASE_URL}/projects`);
      if (Array.isArray(res.data)) setRegisteredProjects(res.data);
    } catch (err) {
      console.error("Error loading project directory", err);
    }
  }, []);

  useEffect(() => {
    let isMounted = true;
    const timer = setTimeout(() => {
      if (isMounted) {
        fetchAccountsOrders();
        fetchPendingClaims();
        fetchProjectsDirectory();
      }
    }, 0);
    return () => { isMounted = false; clearTimeout(timer); };
  }, [fetchAccountsOrders, fetchPendingClaims, fetchProjectsDirectory]);

  // Helper to resolve Project Name even if older expense rows only stored project_code
  const resolveProjectName = useCallback((code, existingName) => {
    if (existingName && existingName.trim()) return existingName;
    const found = registeredProjects.find(p => p.project_code === code);
    return found ? found.project_name : '';
  }, [registeredProjects]);

  const toggleExpandRow = async (poNumber, ticketNumber) => {
    const isCurrentlyExpanded = !!expandedRows[poNumber];
    setExpandedRows(prev => ({ ...prev, [poNumber]: !isCurrentlyExpanded }));
    
    if (!isCurrentlyExpanded && !rowLogs[poNumber]) {
      try {
        const res = await axios.get(`${API_BASE_URL}/requisitions/${ticketNumber}/history`);
        setRowLogs(prev => ({ ...prev, [poNumber]: res.data }));
      } catch (err) {
        console.error("Failed to fetch row history logs", err);
      }
    }
  };

  const calculatePayableNow = (termsStr, grandTotal, explicitAdvPct) => {
    const advNum = parseFloat(explicitAdvPct) || 0;
    if (advNum > 0 && advNum <= 100) {
      return (grandTotal * advNum) / 100;
    }
    if (!termsStr) return grandTotal;
    const match = termsStr.match(/(\d+(?:\.\d+)?)\s*%/);
    if (match && match[1]) {
      const pct = parseFloat(match[1]);
      if (!isNaN(pct) && pct > 0 && pct <= 100) {
        return (grandTotal * pct) / 100;
      }
    }
    return grandTotal;
  };

  // 🎯 MATHEMATICAL OFFSET ENGINE & BILLING LOGIC
  const getLeaseMetrics = (po) => {
    if (!po.is_recurring || !po.contract_end_date) return null;
    
    const end = new Date(po.contract_end_date);
    const today = new Date();
    
    // Calculate precise remaining months
    const monthsLeft = Math.max(0, (end.getFullYear() - today.getFullYear()) * 12 + (end.getMonth() - today.getMonth()));
    
    // Offset Threshold: Security Deposit / Monthly Rent
    const deposit = parseFloat(po.security_deposit_amount) || 0;
    const rate = parseFloat(po.monthly_rate) || 0;
    const threshold = rate > 0 ? Math.ceil(deposit / rate) : 0;
    
    // Offset active if remaining tenure matches or is less than the deposit threshold
    const isOffsetPhase = deposit > 0 && monthsLeft <= threshold && threshold > 0;
    
    // Billing Cycle Alerts
    const triggerDay = parseInt(po.billing_trigger_date) || 5;
    const currentDay = today.getDate();
    const daysUntilDue = triggerDay - currentDay;
    const isDueSoon = daysUntilDue >= 0 && daysUntilDue <= 3;
    const isOverdue = daysUntilDue < 0;
    return { monthsLeft, threshold, isOffsetPhase, triggerDay, daysUntilDue, isDueSoon, isOverdue, deposit };
  };

  const handlePreview = (url, title) => {
    if (!url) return;
    let fullUrl = url.startsWith('/') ? `https://aarvi-procure-system.onrender.com${url}` : url;
    setPreviewDoc({ url: fullUrl, title });
  };

  const openSystemPoView = async (po) => {
    setSelectedSystemPo(po);
    try {
      const quotesRes = await axios.get(`${API_BASE_URL}/requisitions/${po.ticket_number}/quotations`);
      const winningLines = quotesRes.data.filter(q => q.is_selected === true);
      setPoItems(winningLines);
    } catch (err) {
      console.error("Error loading PO items", err);
    }
  };

  const openDisbursementModal = (po) => {
    setSelectedPo(po);
    const metrics = getLeaseMetrics(po);
    
    let defaultUtr = '';
    let defaultRemark = '';
    const isFirstPayment = !po.disbursed_amount || po.disbursed_amount === 0;

    let defaultAmount = isFirstPayment
      ? calculatePayableNow(po.payment_terms, po.grand_total, po.advance_percentage)
      : (po.remaining_balance && po.remaining_balance > 0 ? po.remaining_balance : po.grand_total);

    // 🎯 INITIAL DISBURSEMENT MATH: 1st Month Rent + Security Deposit
    if (metrics && isFirstPayment) {
      const depositAmt = parseFloat(po.security_deposit_amount) || 0;
      const firstMonthRent = parseFloat(po.monthly_rate) || defaultAmount;
      
      if (depositAmt > 0) {
        defaultAmount = firstMonthRent + depositAmt;
        defaultRemark = `Initial Disbursement: 1st Month Rent (₹${firstMonthRent.toLocaleString('en-IN')}) + Security Deposit (₹${depositAmt.toLocaleString('en-IN')})`;
      }
    }

    // 🎯 IF DEPOSIT OFFSET PHASE IS ACTIVE -> Auto-fill the adjustment data
    if (metrics?.isOffsetPhase) {
      defaultUtr = `OFFSET-ADJ-${new Date().getTime().toString().slice(-6)}`;
      defaultRemark = `Automatic rent offset logged against ₹${parseFloat(po.security_deposit_amount || 0).toLocaleString('en-IN')} Security Deposit holding.`;
      defaultAmount = po.monthly_rate || defaultAmount;
    }

    setUtrNo(defaultUtr);
    setPaymentDate(new Date().toISOString().split('T')[0]);
    setPaymentRemark(defaultRemark);
    setTdsAmount(''); 
    setDisbursedAmount(defaultAmount);
    setPaymentFile(null);
    setAlert(null);
  };

  // 🎯 UTR IS OPTIONAL / TEMPORARY SO ACCOUNTS CAN MARK AS DISBURSED SMOOTHLY
  const handleDisbursementSubmit = async () => {
    const finalUtr = utrNo.trim() || 'DISBURSED-PENDING-UTR';
    
    const bankTransfer = parseFloat(disbursedAmount) || 0;
    const taxDeducted = parseFloat(tdsAmount) || 0;
    const totalCleared = bankTransfer + taxDeducted;
    
    if (totalCleared <= 0) {
      setAlert({ type: 'error', message: "Payment clearance amount must be greater than zero." });
      return;
    }
    
    if (totalCleared > (selectedPo.remaining_balance || selectedPo.grand_total) + 1) {
      setAlert({ type: 'error', message: "Error: The total cleared amount (Transfer + TDS) exceeds the remaining PO balance!" });
      return;
    }
    
    setSubmitting(true);
    const formData = new FormData();
    formData.append('utr_no', finalUtr);
    formData.append('payment_date', paymentDate);
    formData.append('payment_remark', paymentRemark);
    formData.append('disbursed_amount', bankTransfer); 
    formData.append('tds_amount', taxDeducted); 
    
    if (paymentFile) {
      formData.append('file', paymentFile);
    }
    
    try {
      await axios.put(`${API_BASE_URL}/purchase-orders/${selectedPo.po_number}/disbursement`, formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });
      setAlert({ type: 'success', message: `Disbursement recorded (${finalUtr})!` });
      setTimeout(() => {
        const fullPaymentCleared = totalCleared >= (selectedPo.remaining_balance || selectedPo.grand_total);
        setSelectedPo(null);
        fetchAccountsOrders();
        fetchPendingClaims();
        if (fullPaymentCleared) setActiveTab('history');
      }, 1500);
    } catch (err) {
      setAlert({
        type: 'error',
        message: err.response?.data?.detail || "Failed to submit payment disbursement details."
      });
    } finally {
      setSubmitting(false);
    }
  };

  // 🎯 DISBURSE EMPLOYEE OR VENDOR CLAIM (UTR OPTIONAL / TEMPORARY)
  const handleDisburseClaim = async (claimId, claimNo) => {
    const rawUtr = claimUtrForms[claimId];
    const finalUtr = rawUtr && rawUtr.trim() ? rawUtr.trim() : 'DISBURSED-PENDING-UTR';

    setClaimSubmitting(true);
    try {
      await axios.put(`${API_BASE_URL}/expenses/${claimId}/pay`, { neft_utr: finalUtr });
      setAlert({ 
        type: 'success', 
        message: rawUtr && rawUtr.trim()
          ? `Claim ${claimNo} marked as Disbursed via UTR: ${finalUtr}`
          : `Claim ${claimNo} marked as Disbursed (UTR Pending)`
      });
      setClaimUtrForms(prev => {
        const next = { ...prev };
        delete next[claimId];
        return next;
      });
      fetchPendingClaims();
    } catch (err) {
      setAlert({ type: 'error', message: "Failed to record payout: " + (err.response?.data?.detail || "System Error") });
    } finally {
      setClaimSubmitting(false);
    }
  };

  // Build unique Project & PM filter lists dynamically
  const projectOptions = useMemo(() => {
    const map = new Map();
    registeredProjects.forEach(p => {
      if (p.project_code) map.set(p.project_code, p.project_name || '');
    });
    orders.forEach(o => {
      if (o.project_code && !map.has(o.project_code)) map.set(o.project_code, o.project_name || '');
    });
    pendingClaims.forEach(c => {
      if (c.project_code && !map.has(c.project_code)) map.set(c.project_code, c.project_name || '');
    });
    return Array.from(map.entries()).map(([code, name]) => ({ code, name }));
  }, [registeredProjects, orders, pendingClaims]);

  const pmOptions = useMemo(() => {
    const set = new Set();
    orders.forEach(o => {
      if (o.project_manager) set.add(o.project_manager);
    });
    pendingClaims.forEach(c => {
      if (c.project_manager_name) set.add(c.project_manager_name);
    });
    return Array.from(set);
  }, [orders, pendingClaims]);

  const isPendingTabStatus = (status) => [
    'PI Approved - Sent to Accounts',
    'Balance Approved - Sent to Accounts',
    'Balance Pending PM Approval',
    'Partially Disbursed'
  ].includes(status);

  const isHistoryTabStatus = (status) => [
    'Dispatched',
    'Partially Delivered',
    'Material Discrepancy Raised',
    'Delivered - GRN Logged'
  ].includes(status);

  const filteredOrders = useMemo(() => {
    return orders.filter(po => {
      const q = searchQuery.toLowerCase();
      const matchesSearch = 
        (po.po_number || '').toLowerCase().includes(q) ||
        (po.arc_number || '').toLowerCase().includes(q) ||
        (po.ticket_number || '').toLowerCase().includes(q) ||
        (po.vendor_name || '').toLowerCase().includes(q) ||
        (po.project_code || '').toLowerCase().includes(q) ||
        (po.project_name || '').toLowerCase().includes(q);
      
      const matchesProject = projectFilter === 'ALL' || po.project_code === projectFilter;
      const matchesPm = pmFilter === 'ALL' || (po.project_manager || '') === pmFilter;

      const matchesTab = activeTab === 'pending'
        ? isPendingTabStatus(po.status)
        : isHistoryTabStatus(po.status);

      return matchesSearch && matchesProject && matchesPm && matchesTab;
    });
  }, [orders, searchQuery, projectFilter, pmFilter, activeTab]);

  const filteredClaims = useMemo(() => {
    return pendingClaims.filter(c => {
      const q = searchQuery.toLowerCase();
      const resolvedName = resolveProjectName(c.project_code, c.project_name);
      const matchesSearch =
        (c.claim_number || '').toLowerCase().includes(q) ||
        (c.emp_name || '').toLowerCase().includes(q) ||
        (c.emp_code || '').toLowerCase().includes(q) ||
        (c.vendor_name || '').toLowerCase().includes(q) ||
        (c.project_code || '').toLowerCase().includes(q) ||
        resolvedName.toLowerCase().includes(q);

      const matchesProject = projectFilter === 'ALL' || c.project_code === projectFilter;
      const matchesPm = pmFilter === 'ALL' || (c.project_manager_name || '') === pmFilter;

      return matchesSearch && matchesProject && matchesPm;
    });
  }, [pendingClaims, searchQuery, projectFilter, pmFilter, resolveProjectName]);

  const pendingCount = useMemo(() => orders.filter(o => isPendingTabStatus(o.status)).length, [orders]);
  const completedCount = useMemo(() => orders.filter(o => isHistoryTabStatus(o.status)).length, [orders]);
  const claimsCount = useMemo(() => pendingClaims.length, [pendingClaims]);

  return (
    <div className="space-y-6 relative pb-10 px-1 sm:px-2 md:px-4 lg:px-0">
      
      {/* 1. SMOOTH INLINE DOCUMENT PREVIEW MODAL */}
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

      {/* 2. LIVE SYSTEM PO VIEWER MODAL */}
      {selectedSystemPo && (
        <div 
          className="fixed inset-0 z-[100] bg-slate-900/80 backdrop-blur-sm flex items-center justify-center p-2 sm:p-6 animate-in fade-in duration-200"
          onClick={() => setSelectedSystemPo(null)} 
        >
          <div 
            className="bg-slate-100 rounded-2xl shadow-2xl w-full max-w-5xl h-[90vh] flex flex-col overflow-hidden relative"
            onClick={(e) => e.stopPropagation()} 
          >
            <div className="bg-[#2c2a57] p-4 text-white flex justify-between items-center shrink-0 z-10 print:hidden">
              <div className="flex items-center gap-2">
                <FileText size={18} className="text-indigo-300" />
                <h3 className="font-extrabold text-xs sm:text-sm uppercase tracking-wider">System Generated Purchase Order</h3>
              </div>
              <div className="flex items-center gap-3">
                <Button variant="ghost" onClick={() => window.print()} className="text-xs bg-white/10 hover:bg-white/20 text-white border-0 py-1.5 px-3">
                  <Printer size={14} className="mr-1.5 inline" /> Print
                </Button>
                <button onClick={() => setSelectedSystemPo(null)} className="text-slate-300 hover:text-white bg-white/10 p-1.5 rounded-full transition-colors">
                  <X size={16} />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-y-auto p-3 sm:p-8 custom-scrollbar">
              <div className="bg-white p-5 sm:p-8 md:p-12 mx-auto border border-slate-200 shadow-sm max-w-4xl text-sm text-slate-800 font-sans print:shadow-none print:border-none print:p-0">
                
                <div className="w-full text-xs text-slate-700 font-sans relative avoid-break">
                  <div className="w-full bg-white relative z-10 mb-1">
                    <img src={Letterhead} alt="Aarvi Letterhead" className="w-full h-auto object-contain select-none" onError={(e) => e.target.style.display='none'} />
                  </div>
                  <div className="mt-2 flex flex-wrap justify-between items-baseline border-t border-slate-400 pt-1 font-mono text-[11px] relative z-10 gap-2">
                    <span className="font-black text-slate-900">Ref: AEL/{selectedSystemPo.vendor_name?.substring(0,6).toUpperCase()}-PO/{selectedSystemPo.po_number?.split('-')[2]}</span>
                    <span className="font-bold text-slate-800">Date: {selectedSystemPo.generated_at}</span>
                  </div>
                  <h1 className="text-base font-black text-slate-950 tracking-wider uppercase text-center mt-2 bg-slate-100 py-1 border-y border-slate-400 relative z-10">
                    {selectedSystemPo.arc_number ? `ARC Call-Off (${selectedSystemPo.arc_number})` : 'Purchase Order'}
                  </h1>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 sm:gap-12 my-6 sm:my-8">
                  <div>
                    <h3 className="text-[10px] font-black uppercase text-indigo-500 tracking-wider mb-1">To Vendor</h3>
                    <p className="font-extrabold text-slate-900 text-sm uppercase">M/s. {selectedSystemPo.vendor_name}</p>
                    <p className="text-slate-600 text-xs mt-1">{selectedSystemPo.vendor_address || "Address Not Available"}</p>
                    <p className="text-slate-600 text-xs mt-1 font-mono">Contact: {selectedSystemPo.vendor_contact || "N/A"}</p>
                  </div>
                  <div className="sm:text-right">
                    <h3 className="text-[10px] font-black uppercase text-[#0b9c54] tracking-wider mb-1">Project Destination</h3>
                    <p className="font-extrabold text-slate-900 text-sm">{selectedSystemPo.project_name}</p>
                    <p className="text-slate-600 text-xs mt-1 font-mono">Project Code: {selectedSystemPo.project_code}</p>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left mb-6 border-collapse border border-slate-400 min-w-[500px]">
                    <thead>
                      <tr className="bg-slate-50 text-slate-700 text-[10px] uppercase tracking-wider border-b border-slate-400">
                        <th className="py-2.5 px-3 border-r border-slate-400 text-center w-12">Sr.</th>
                        <th className="py-2.5 px-3 border-r border-slate-400">Description & Specifications</th>
                        <th className="py-2.5 px-3 border-r border-slate-400 text-center w-20">Qty</th>
                        <th className="py-2.5 px-3 text-right w-32">Total Price (₹)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {poItems.map((item, i) => (
                        <tr key={i} className="text-xs border-b border-slate-300">
                          <td className="py-3 px-3 border-r border-slate-400 text-center text-slate-600 font-mono">{i + 1}</td>
                          <td className="py-3 px-3 border-r border-slate-400 font-bold text-slate-800">{item.product_description} {item.make_brand && `(${item.make_brand})`}</td>
                          <td className="py-3 px-3 border-r border-slate-400 text-center font-mono font-bold">{item.quantity || 1}</td>
                          <td className="py-3 px-3 text-right font-mono font-black text-slate-900">{(item.base_total_value || item.total_amount || 0).toLocaleString('en-IN', {minimumFractionDigits: 2})}</td>
                        </tr>
                      ))}
                      <tr className="font-black bg-slate-100 border-t-2 border-slate-400 text-black">
                        <td colSpan="3" className="py-2.5 px-3 border-r border-slate-400 text-right uppercase text-[10px]">Net Amount Payable (Incl. GST)</td>
                        <td className="py-2.5 px-3 text-right font-mono text-sm">{selectedSystemPo.grand_total.toLocaleString('en-IN', {minimumFractionDigits: 2})}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>

                <div className="text-xs space-y-2 mt-8 text-slate-700">
                  <p><strong className="text-slate-900 uppercase">Payment Terms:</strong> {selectedSystemPo.payment_terms || "100% Payable on Delivery"}</p>
                  <p><strong className="text-slate-900 uppercase">Billing Status:</strong> Proforma Invoice Generated</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* HEADER SECTION WITH 3 TABS */}
      <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center border-b border-slate-200 pb-5 gap-4">
        <div>
          <h1 className="text-xl md:text-2xl font-extrabold text-[#2c2a57] tracking-tight">Accounts & Disbursement Desk</h1>
          <p className="text-xs md:text-sm text-slate-500 font-medium mt-1">Verify Proforma Invoices, execute PM-approved milestone transfers, and disburse site expenses.</p>
        </div>
        
        <div className="w-full lg:w-auto overflow-x-auto pb-1 lg:pb-0">
          <div className="flex gap-1.5 bg-slate-100 p-1.5 rounded-xl border border-slate-200 w-max min-w-full">
            <Button 
              variant={activeTab === 'pending' ? 'primary' : 'ghost'} 
              onClick={() => setActiveTab('pending')} 
              className="text-[11px] md:text-xs py-2 px-3 flex-1 whitespace-nowrap"
            >
              <Wallet size={14} className="mr-1.5 inline" /> <span>Pending PO Payments ({pendingCount})</span>
            </Button>
            {/* 🎯 PM-Approved Site Claims (Employee & Vendor) */}
            <Button 
              variant={activeTab === 'employee_claims' ? 'primary' : 'ghost'} 
              onClick={() => setActiveTab('employee_claims')} 
              className="text-[11px] md:text-xs py-2 px-3 flex-1 whitespace-nowrap"
            >
              <Receipt size={14} className="mr-1.5 inline" /> 
              <span>Site Claims {claimsCount > 0 && <span className="ml-1 bg-amber-500 text-white px-1.5 py-0.5 rounded-full text-[9px]">{claimsCount}</span>}</span>
            </Button>
            <Button 
              variant={activeTab === 'history' ? 'primary' : 'ghost'} 
              onClick={() => setActiveTab('history')} 
              className="text-[11px] md:text-xs py-2 px-3 flex-1 whitespace-nowrap"
            >
              <CheckSquare size={14} className="mr-1.5 inline" /> <span>Cleared Ledger ({completedCount})</span>
            </Button>
          </div>
        </div>
      </div>

      {alert && (
        <div className={`p-4 rounded-xl flex items-center space-x-3 border shadow-sm ${alert.type === 'success' ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-rose-50 border-rose-200 text-rose-800'}`}>
          {alert.type === 'success' ? <CheckCircle2 size={18} className="flex-shrink-0" /> : <AlertCircle size={18} className="flex-shrink-0" />}
          <span className="font-semibold text-xs md:text-sm">{alert.message}</span>
        </div>
      )}

      {/* METRICS ROW */}
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4 md:gap-5">
        <Card className="p-4 flex items-center space-x-4 border-l-4 border-indigo-500 bg-white shadow-2xs">
          <div className="p-3 rounded-xl bg-indigo-50 text-indigo-600"><Landmark size={20} /></div>
          <div>
            <p className="text-[10px] sm:text-xs font-bold text-slate-400 uppercase tracking-wider">Awaiting Disbursement</p>
            <h3 className="text-lg sm:text-xl font-black text-slate-900 mt-0.5">{pendingCount} POs</h3>
          </div>
        </Card>
        
        <Card className="p-4 flex items-center space-x-4 border-l-4 border-amber-500 bg-white shadow-2xs">
          <div className="p-3 rounded-xl bg-amber-50 text-amber-600"><Receipt size={20} /></div>
          <div>
            <p className="text-[10px] sm:text-xs font-bold text-slate-400 uppercase tracking-wider">PM-Approved Site Claims</p>
            <h3 className="text-lg sm:text-xl font-black text-slate-900 mt-0.5">{claimsCount} Claims</h3>
          </div>
        </Card>

        <Card className="p-4 flex items-center space-x-4 border-l-4 border-emerald-500 bg-white shadow-2xs sm:col-span-2 md:col-span-1">
          <div className="p-3 rounded-xl bg-emerald-50 text-emerald-600"><CheckCircle2 size={20} /></div>
          <div>
            <p className="text-[10px] sm:text-xs font-bold text-slate-400 uppercase tracking-wider">Disbursed & Dispatched</p>
            <h3 className="text-lg sm:text-xl font-black text-slate-900 mt-0.5">{completedCount} Orders</h3>
          </div>
        </Card>
      </div>

      {/* SEARCH + PROJECT FILTER + PROJECT MANAGER FILTER BAR */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-3 bg-slate-50 p-3 rounded-xl border border-slate-200">
        <div className="md:col-span-6 relative">
          <Search className="absolute left-3 top-2.5 text-slate-400" size={15} />
          <input 
            type="text" 
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={activeTab === 'employee_claims' ? "Search Claim No, Employee, Vendor, or Project..." : "Search PO number, ARC ref, vendor, or project..."} 
            className="w-full bg-white border border-slate-200 rounded-lg pl-9 pr-4 py-2 text-xs text-slate-800 outline-none focus:border-[#2c2a57] shadow-3xs"
          />
        </div>

        <div className="md:col-span-3">
          <select
            value={projectFilter}
            onChange={(e) => setProjectFilter(e.target.value)}
            className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs font-semibold text-slate-700 outline-none focus:border-[#2c2a57] shadow-3xs"
          >
            <option value="ALL">All Projects</option>
            {projectOptions.map(p => (
              <option key={p.code} value={p.code}>
                {p.code}{p.name ? ` — ${p.name}` : ''}
              </option>
            ))}
          </select>
        </div>

        <div className="md:col-span-3">
          <select
            value={pmFilter}
            onChange={(e) => setPmFilter(e.target.value)}
            className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs font-semibold text-slate-700 outline-none focus:border-[#2c2a57] shadow-3xs"
          >
            <option value="ALL">All Project Managers</option>
            {pmOptions.map(pm => (
              <option key={pm} value={pm}>{pm}</option>
            ))}
          </select>
        </div>
      </div>

      {/* 🎯 TAB 3: SITE CLAIMS QUEUE (PM-APPROVED EMPLOYEE & VENDOR EXPENSES) */}
      {activeTab === 'employee_claims' && (
        <div className="space-y-6 animate-in fade-in duration-300">
          <div className="bg-amber-50 border border-amber-200 p-4 rounded-xl flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2">
            <div>
              <h2 className="font-black text-amber-900 flex items-center gap-2 text-sm md:text-base">
                <Receipt size={18} /> PM-Approved Employee & Vendor Claims Pending Disbursement
              </h2>
              <p className="text-xs text-amber-700 mt-0.5">
                Mark claims as disbursed immediately (UTR is optional if bank reference is pending). Client-billable claims route straight to Invoice & Recovery.
              </p>
            </div>
            <span className="text-xs font-bold text-amber-900 bg-amber-200/60 px-3 py-1 rounded-lg shrink-0">
              {filteredClaims.length} Claims
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredClaims.length === 0 ? (
              <Card className="p-12 text-center text-slate-400 border-dashed border-2 col-span-full">
                No PM-approved site expense claims currently pending disbursement.
              </Card>
            ) : (
              filteredClaims.map(claim => {
                const isVendor = claim.expense_type === 'Vendor' || (claim.emp_code && String(claim.emp_code).startsWith('VND-'));
                const pName = resolveProjectName(claim.project_code, claim.project_name);

                return (
                  <Card key={claim.id} className="p-0 overflow-hidden border-slate-200 shadow-sm flex flex-col justify-between bg-white">
                    <div>
                      <div className="bg-slate-50 p-3 border-b border-slate-100 flex justify-between items-center gap-2">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono font-black text-[#2c2a57] text-xs">{claim.claim_number}</span>
                          <span className={`text-[9px] font-black uppercase px-1.5 py-0.5 rounded flex items-center gap-1 ${isVendor ? 'bg-slate-800 text-white' : 'bg-indigo-100 text-indigo-700'}`}>
                            {isVendor ? <Building2 size={10} /> : <User size={10} />}
                            {isVendor ? 'Vendor' : 'Employee'}
                          </span>
                        </div>
                        <span className="text-[9px] font-bold uppercase text-slate-600 bg-white border border-slate-200 px-2 py-0.5 rounded truncate max-w-[120px]">
                          {claim.expense_category}
                        </span>
                      </div>
                      
                      <div className="p-4 space-y-3 text-xs">
                        <div className="flex justify-between items-start gap-2">
                          <div>
                            <p className="font-black text-[#2c2a57] text-sm">
                              {claim.project_code}{pName ? ` — ${pName}` : ''}
                            </p>
                            {isVendor ? (
                              <p className="text-slate-600 font-semibold mt-0.5">
                                Vendor: {claim.vendor_name || claim.emp_name} ({claim.vendor_invoice_no || String(claim.emp_code || '').replace('VND-', '')})
                              </p>
                            ) : (
                              <p className="text-slate-500 font-medium mt-0.5">
                                Employee: {claim.emp_name} ({claim.emp_code})
                              </p>
                            )}
                            {claim.project_manager_name && (
                              <p className="text-[10px] text-emerald-700 font-bold mt-1">
                                Approved by PM: {claim.project_manager_name}
                              </p>
                            )}
                          </div>
                          <span className={`text-[9px] font-bold px-2 py-0.5 rounded shrink-0 ${claim.is_billable_to_client ? 'bg-cyan-50 text-cyan-700 border border-cyan-200' : 'bg-slate-100 text-slate-600'}`}>
                            {claim.is_billable_to_client ? 'Client Billable' : 'Company Cost'}
                          </span>
                        </div>

                        <div className="bg-slate-50 p-3 rounded-lg border border-slate-200 flex justify-between items-center">
                          <div>
                            <span className="text-[9px] font-bold uppercase text-slate-400 block">Amount Payable</span>
                            <span className="font-mono font-black text-slate-900 text-base">₹{Number(claim.total_amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
                          </div>
                          <button 
                            onClick={() => handlePreview(claim.receipt_url, `Receipt: ${claim.claim_number}`)}
                            className="text-[10px] font-bold text-indigo-600 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 px-2.5 py-1.5 rounded flex items-center gap-1"
                          >
                            <ExternalLink size={12} /> View Bill
                          </button>
                        </div>
                        <p className="text-[10px] text-slate-400 font-mono">Submitted on: {claim.created_at}</p>
                      </div>
                    </div>

                    <div className="p-4 bg-slate-50 border-t border-slate-100 space-y-2">
                      <label className="text-[9px] font-black uppercase text-slate-500 tracking-wider block">
                        NEFT / UTR Number (Optional — Leave blank if temporary)
                      </label>
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input 
                          type="text" 
                          placeholder="Optional UTR (e.g. UTRN98234123)" 
                          value={claimUtrForms[claim.id] || ''}
                          onChange={(e) => setClaimUtrForms(prev => ({ ...prev, [claim.id]: e.target.value }))}
                          className="w-full text-xs px-2.5 py-2 border border-slate-200 rounded-lg outline-none focus:border-indigo-500 bg-white"
                        />
                        <Button 
                          variant="primary" 
                          onClick={() => handleDisburseClaim(claim.id, claim.claim_number)}
                          disabled={claimSubmitting}
                          className="bg-[#0b9c54] hover:bg-emerald-600 text-xs px-3 py-2 shrink-0 w-full sm:w-auto"
                        >
                          <Send size={12} className="mr-1 inline" /> Mark Disbursed
                        </Button>
                      </div>
                    </div>
                  </Card>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* 📱 MOBILE & TABLET RESPONSIVE CARD VIEW (Hidden on lg and up) */}
      {activeTab !== 'employee_claims' && (
        <div className="lg:hidden space-y-4">
          {filteredOrders.length === 0 ? (
            <Card className="p-8 text-center text-slate-400 text-sm border-dashed border-2">
              No orders found in this view.
            </Card>
          ) : (
            filteredOrders.map((po) => {
              const hasPriorPayment = (po.disbursed_amount || 0) > 0;
              const isActionablePending = isPendingTabStatus(po.status);
              const isLockedByPmGate = !!po.requires_pm_balance_gate || po.status === 'Balance Pending PM Approval';
              const isExpanded = !!expandedRows[po.po_number];
              const logs = rowLogs[po.po_number] || [];
              const paymentLogs = logs.filter(l => l.action_taken.includes("Disbursement") || l.action_taken.includes("Payment") || l.action_taken.includes("Balance"));
              
              const metrics = getLeaseMetrics(po);
              return (
                <Card key={po.po_number} className={`p-4 space-y-4 bg-white border-slate-200 ${hasPriorPayment && isActionablePending ? 'border-l-4 border-l-amber-500' : ''}`}>
                  <div className="flex justify-between items-start border-b border-slate-100 pb-3 gap-2">
                    <div>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-mono font-black text-[#2c2a57] text-sm">{po.po_number}</span>
                        {po.arc_number && (
                          <span className="text-[9px] font-black uppercase bg-emerald-100 text-emerald-800 border border-emerald-200 px-1.5 py-0.5 rounded flex items-center gap-0.5">
                            <Layers size={9} /> {po.arc_number}
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] text-slate-400 font-mono mt-0.5">{po.ticket_number}</div>
                      <div className="text-xs font-bold text-[#2c2a57] mt-1">
                        {po.project_code} — {po.project_name}
                      </div>
                    </div>
                    <div className="flex flex-col items-end gap-2 shrink-0">
                      <StatusBadge status={po.status} />
                      {hasPriorPayment && (
                        <button onClick={() => toggleExpandRow(po.po_number, po.ticket_number)} className="flex items-center gap-1 text-[10px] font-bold text-indigo-600 bg-indigo-50 px-2 py-1 rounded">
                          View Payment Ledger {isExpanded ? <ChevronUp size={12}/> : <ChevronDown size={12}/>}
                        </button>
                      )}
                    </div>
                  </div>
                  
                  <div className="grid grid-cols-2 gap-3 text-xs">
                    <div className="col-span-2">
                      <span className="text-[9px] font-bold text-slate-400 uppercase block mb-0.5">Vendor</span>
                      <span className="font-bold text-slate-800 line-clamp-1">{po.vendor_name}</span>
                    </div>
                    
                    {/* Financial Breakdown Mobile */}
                    <div className="col-span-2 bg-slate-50 p-2.5 rounded-lg border border-slate-200 space-y-1 mt-1">
                      <div className="flex justify-between items-center text-xs">
                        <span className="font-bold text-slate-500">Total PO Value:</span>
                        <span className="font-mono font-bold text-slate-800">₹{po.grand_total.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
                      </div>
                      {po.disbursed_amount > 0 && (
                        <div className="flex justify-between items-center text-xs text-emerald-600 font-bold">
                          <span>Already Paid:</span>
                          <span className="font-mono">₹{po.disbursed_amount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
                        </div>
                      )}
                      {(po.remaining_balance > 0 || !po.disbursed_amount) && (
                        <div className="flex justify-between items-center text-xs pt-1 border-t border-slate-200/60">
                          <span className="font-bold text-rose-600">Balance Pending:</span>
                          <span className="font-mono font-black text-rose-600 text-sm">₹{(po.remaining_balance || po.grand_total).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
                        </div>
                      )}
                      {po.balance_due_date && po.remaining_balance > 1 && (
                        <div className="text-[10px] font-bold text-amber-800 pt-1 flex justify-between">
                          <span>Milestone Clause Due:</span>
                          <span className="font-mono">{po.balance_due_date}</span>
                        </div>
                      )}
                      
                      {/* RECURRING BILLING INFO (Mobile) */}
                      {metrics && (
                        <div className="mt-2 pt-2 border-t border-dashed border-slate-200">
                          <div className="flex justify-between text-[10px] text-purple-700 font-bold">
                            <span>Billing Trigger: {metrics.triggerDay}{metrics.triggerDay === 1 ? 'st' : metrics.triggerDay === 2 ? 'nd' : metrics.triggerDay === 3 ? 'rd' : 'th'}</span>
                            <span title="Months Left / Total Tenure">Left: {metrics.monthsLeft} / {po.contract_duration || 'N/A'} Mos</span>
                          </div>
                          {metrics.deposit > 0 && (
                            <div className="text-[9px] text-purple-500 font-bold mt-1 uppercase tracking-tight">Deposit Held: ₹{metrics.deposit.toLocaleString()}</div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Expanded Payment Ledger Mobile */}
                  {isExpanded && hasPriorPayment && (
                    <div className="bg-amber-50/50 p-3 rounded-lg border border-amber-100 space-y-2">
                      <span className="text-[9px] font-black uppercase text-amber-800 tracking-wider">Payment History Audit</span>
                      <div className="space-y-2">
                        {paymentLogs.map((log, idx) => (
                          <div key={idx} className="bg-white p-2 border border-slate-200 rounded text-[10px] space-y-1">
                            <p className="font-bold text-slate-700">{(log.remarks || '').split(' | Proof')[0]}</p>
                            <p className="text-[9px] font-mono text-slate-400">Logged on: {log.timestamp}</p>
                            {log.remarks && log.remarks.includes('Proof File:') && (
                              <button onClick={() => handlePreview(log.remarks.split('Proof File: ')[1], `Payment Advice`)} className="mt-1 text-[9px] font-bold text-indigo-600 bg-indigo-50 px-2 py-1 rounded w-max flex items-center gap-1">
                                <Paperclip size={10} /> View Bank Receipt
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Document Links Mobile */}
                  <div className="border-t border-slate-100 pt-3 space-y-2">
                    <span className="text-[10px] font-bold text-slate-500 uppercase block">Audit Vault:</span>
                    <div className="flex flex-col gap-1.5">
                      {po.signed_po_url ? (
                        <button 
                          onClick={() => handlePreview(po.signed_po_url, `Signed PO Document`)} 
                          className="text-[10px] font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 px-2 py-1.5 rounded hover:bg-indigo-100 transition-colors flex items-center justify-between"
                        >
                          <span className="flex items-center gap-1">✍️ Signed PO</span>
                          <ExternalLink size={10} />
                        </button>
                      ) : (
                        <button 
                          onClick={() => openSystemPoView(po)} 
                          className="text-[10px] font-bold text-indigo-700 bg-white border border-indigo-200 px-2 py-1.5 rounded hover:bg-indigo-50 transition-colors flex items-center justify-between shadow-3xs"
                        >
                          <span className="flex items-center gap-1">📄 System Generated PO</span>
                          <ExternalLink size={10} />
                        </button>
                      )}
                      {po.proforma_invoice_url ? (
                        <button 
                          onClick={() => handlePreview(po.proforma_invoice_url, `Proforma Invoice #${po.invoice_no}`)} 
                          className="text-[10px] font-bold text-amber-700 bg-amber-50 border border-amber-200 px-2 py-1.5 rounded hover:bg-amber-100 transition-colors flex items-center justify-between"
                        >
                          <span className="flex items-center gap-1">📄 PI ({po.invoice_no || 'Pending'})</span>
                          <ExternalLink size={10} />
                        </button>
                      ) : (
                        <span className="text-[10px] text-slate-400 italic bg-slate-50 px-2 py-1 rounded w-full block">No PI Attached</span>
                      )}
                      {po.tax_invoice_url ? (
                        <button 
                          onClick={() => handlePreview(po.tax_invoice_url, `Tax Invoice #${po.tax_invoice_no}`)} 
                          className="text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-1.5 rounded hover:bg-emerald-100 transition-colors flex items-center justify-between"
                        >
                          <span className="flex items-center gap-1">🧾 Tax Inv ({po.tax_invoice_no || 'Attached'})</span>
                          <ExternalLink size={10} />
                        </button>
                      ) : (
                        <span className="text-[10px] text-slate-400 italic bg-slate-50 px-2 py-1 rounded w-full block">Tax Inv Pending</span>
                      )}
                    </div>
                  </div>

                  {/* ACCOUNTS ACTION LAYER (Mobile) */}
                  <div className="pt-2">
                    {isActionablePending ? (
                      isLockedByPmGate ? (
                        <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-center space-y-1">
                          <span className="text-[11px] font-black text-amber-800 flex items-center justify-center gap-1">
                            <Lock size={12} /> Awaiting PM Balance Approval
                          </span>
                          <span className="text-[10px] text-amber-700 block">
                            Purchase/PM must approve pending milestone balance before release.
                          </span>
                        </div>
                      ) : (
                        <div className="space-y-2">
                          {metrics?.isDueSoon && !metrics?.isOffsetPhase && (
                            <div className="text-[10px] bg-amber-100 text-amber-800 font-bold px-2 py-1 rounded text-center animate-pulse">
                              ⚠️ Rent Due in {metrics.daysUntilDue} Days
                            </div>
                          )}
                          
                          {metrics?.isOffsetPhase ? (
                            <Button variant="danger" onClick={() => openDisbursementModal(po)} className="w-full text-xs py-2 bg-rose-600 hover:bg-rose-700 shadow-3xs flex items-center justify-center gap-1.5">
                              <AlertOctagon size={14} /> Log Deposit Offset
                            </Button>
                          ) : (
                            <Button variant="primary" onClick={() => openDisbursementModal(po)} className="w-full text-xs py-2 bg-[#0b9c54] hover:bg-emerald-600 shadow-3xs">
                              {po.status === 'Balance Approved - Sent to Accounts'
                                ? "Clear PM-Approved Balance"
                                : hasPriorPayment
                                ? "Clear Remaining Balance"
                                : "Process Payment"}
                            </Button>
                          )}
                        </div>
                      )
                    ) : (
                      <div className="bg-emerald-50 border border-emerald-100 rounded-lg p-3 text-center space-y-1">
                        <span className="text-[11px] font-bold text-emerald-700 block">UTR: {po.utr_no || 'Pending'}</span>
                        <span className="text-[9px] font-bold text-emerald-600 block">100% Cleared: ₹{(po.disbursed_amount || po.grand_total).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
                      </div>
                    )}
                  </div>
                </Card>
              );
            })
          )}
        </div>
      )}

      {/* 💻 DESKTOP TABLE VIEW (Visible on lg and up) */}
      {activeTab !== 'employee_claims' && (
        <Card className="hidden lg:block overflow-hidden border-slate-200 shadow-sm bg-white">
          <div className="overflow-x-auto custom-scrollbar">
            <table className="w-full text-left border-collapse min-w-[1100px]">
              <thead>
                <tr className="text-[10px] uppercase font-black tracking-wider text-slate-400 bg-slate-50 border-b border-slate-200">
                  <th className="p-4 w-40">PO / Ticket Code</th>
                  <th className="p-4 w-48">Project Scope</th>
                  <th className="p-4 w-48">Vendor Information</th>
                  <th className="p-4 text-right w-44">Financial Breakdown</th>
                  <th className="p-4 w-60">Document Vault & Terms</th>
                  <th className="p-4 w-36 text-center">Workflow Status</th>
                  <th className="p-4 text-center w-44">Accounts Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs text-slate-700">
                {filteredOrders.length === 0 ? (
                  <tr>
                    <td colSpan="7" className="p-8 text-center text-slate-400 text-sm">
                      No orders found in this view.
                    </td>
                  </tr>
                ) : (
                  filteredOrders.map((po) => {
                    const hasPriorPayment = (po.disbursed_amount || 0) > 0;
                    const isActionablePending = isPendingTabStatus(po.status);
                    const isLockedByPmGate = !!po.requires_pm_balance_gate || po.status === 'Balance Pending PM Approval';
                    const isExpanded = !!expandedRows[po.po_number];
                    const logs = rowLogs[po.po_number] || [];
                    const paymentLogs = logs.filter(l => l.action_taken.includes("Disbursement") || l.action_taken.includes("Payment") || l.action_taken.includes("Balance"));
                    
                    const metrics = getLeaseMetrics(po);
                    return (
                      <React.Fragment key={po.po_number}>
                        <tr className={`hover:bg-slate-50/50 transition-colors ${hasPriorPayment && isActionablePending ? 'bg-amber-50/20' : ''} ${isExpanded ? 'bg-indigo-50/20' : ''} ${metrics?.isOffsetPhase ? 'bg-rose-50/20' : ''}`}>
                          
                          <td className="p-4 align-top">
                            <div className="font-mono font-black text-[#2c2a57] text-sm">{po.po_number}</div>
                            {po.arc_number && (
                              <span className="inline-flex items-center gap-1 text-[9px] font-black uppercase bg-emerald-100 text-emerald-800 border border-emerald-200 px-1.5 py-0.5 rounded mt-0.5">
                                <Layers size={9} /> {po.arc_number}
                              </span>
                            )}
                            <div className="text-[10px] text-slate-400 font-mono mt-0.5">{po.ticket_number}</div>
                            {hasPriorPayment && (
                              <button onClick={() => toggleExpandRow(po.po_number, po.ticket_number)} className="mt-2 text-[9px] font-black uppercase flex items-center gap-1 text-amber-600 bg-white border border-amber-200 px-1.5 py-0.5 rounded hover:bg-amber-100">
                                {isExpanded ? <ChevronUp size={10} /> : <ChevronDown size={10} />} Payment Ledger
                              </button>
                            )}
                          </td>
                          
                          <td className="p-4 align-top">
                            <div className="font-bold text-[#2c2a57]">{po.project_code}</div>
                            <div className="text-[11px] font-semibold text-slate-600 truncate w-44" title={po.project_name}>{po.project_name}</div>
                            {po.project_manager && (
                              <div className="text-[9px] text-slate-400 font-mono mt-0.5">PM: {po.project_manager}</div>
                            )}
                          </td>
                          
                          <td className="p-4 align-top">
                            <div className="font-extrabold text-slate-800 uppercase line-clamp-1" title={po.vendor_name}>{po.vendor_name}</div>
                            <div className="text-[10px] font-mono text-slate-500 truncate mt-0.5">{po.vendor_contact} | {po.vendor_email}</div>
                          </td>
                          
                          {/* FINANCIAL BREAKDOWN & RECURRING / MILESTONE INFO */}
                          <td className="p-4 text-right font-mono align-top bg-slate-50/30 space-y-1 border-l border-slate-100">
                            <div>
                              <span className="text-[9px] font-bold text-slate-400 uppercase block">Total Value:</span>
                              <span className="font-extrabold text-slate-800">₹{po.grand_total.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
                            </div>
                            
                            {po.disbursed_amount > 0 && (
                              <div className="pt-0.5 text-emerald-600">
                                <span className="text-[9px] font-bold uppercase block">Already Paid:</span>
                                <span className="font-bold">₹{po.disbursed_amount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
                              </div>
                            )}
                            {(po.remaining_balance > 0 || !po.disbursed_amount) && (
                              <div className="pt-1 border-t border-slate-200/60">
                                <span className="text-[9px] font-bold text-rose-500 uppercase block">Pending Balance:</span>
                                <span className="font-black text-rose-600 text-sm">₹{(po.remaining_balance || po.grand_total).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
                              </div>
                            )}
                            {po.balance_due_date && po.remaining_balance > 1 && (
                              <div className="text-[9px] font-bold text-amber-800 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded text-center mt-1">
                                Clause Due: {po.balance_due_date}
                              </div>
                            )}
                            
                            {metrics && (
                              <div className={`mt-2 p-1.5 rounded text-[9px] border text-left ${metrics.isOffsetPhase ? 'bg-rose-50 border-rose-200' : 'bg-purple-50 border-purple-100'}`}>
                                <div className={`flex justify-between font-bold mb-0.5 ${metrics.isOffsetPhase ? 'text-rose-800' : 'text-purple-800'}`}>
                                  <span>Cycle: {metrics.triggerDay}{metrics.triggerDay === 1 ? 'st' : metrics.triggerDay === 2 ? 'nd' : metrics.triggerDay === 3 ? 'rd' : 'th'} / mo</span>
                                  <span title="Months Left / Total Tenure">Left: {metrics.monthsLeft} / {po.contract_duration || 'N/A'} Mos</span>
                                </div>
                                {metrics.deposit > 0 && (
                                  <div className={`font-bold border-t pt-0.5 mt-0.5 uppercase tracking-tight ${metrics.isOffsetPhase ? 'text-rose-600 border-rose-200' : 'text-purple-600 border-purple-100'}`}>
                                    Deposit Held: ₹{metrics.deposit.toLocaleString()}
                                  </div>
                                )}
                              </div>
                            )}
                          </td>
                          
                          {/* DOCUMENT VAULT */}
                          <td className="p-4 align-top space-y-2 border-l border-slate-100">
                            <div className="inline-block bg-indigo-50 border border-indigo-200 rounded px-2 py-0.5 text-[10px] font-black text-indigo-800 truncate max-w-full" title={po.payment_terms}>
                              Terms: {po.payment_terms || '100% Payable'}
                            </div>
                            <div className="flex flex-col gap-1.5">
                              {po.signed_po_url ? (
                                <button onClick={() => handlePreview(po.signed_po_url, `Signed PO - ${po.po_number}`)} className="flex items-center justify-between bg-white border border-slate-200 px-2 py-1 rounded text-[10px] hover:border-indigo-400 transition-colors shadow-3xs w-full text-left">
                                  <span className="font-bold text-slate-700 flex items-center gap-1">✍️ Signed PO</span><ExternalLink size={10} className="text-indigo-400 flex-shrink-0" />
                                </button>
                              ) : (
                                <button onClick={() => openSystemPoView(po)} className="flex items-center justify-between bg-white border border-slate-200 px-2 py-1 rounded text-[10px] hover:border-indigo-400 transition-colors shadow-3xs w-full text-left">
                                  <span className="font-bold text-slate-700 flex items-center gap-1">📄 System PO</span><span className="text-[9px] font-black text-indigo-600 uppercase">View</span>
                                </button>
                              )}
                              
                              {po.proforma_invoice_url ? (
                                <button onClick={() => handlePreview(po.proforma_invoice_url, `Proforma Invoice #${po.invoice_no}`)} className="flex items-center justify-between bg-amber-50/60 border border-amber-200 px-2 py-1 rounded text-[10px] hover:border-amber-400 transition-colors shadow-3xs w-full text-left">
                                  <span className="font-bold text-amber-800 flex items-center gap-1 truncate max-w-[130px]">📄 PI #{po.invoice_no}</span><ExternalLink size={10} className="text-amber-500 flex-shrink-0" />
                                </button>
                              ) : (
                                <span className="text-[9px] italic text-slate-400 pl-1 block">No PI Attached</span>
                              )}
                              
                              {po.tax_invoice_url ? (
                                <button onClick={() => handlePreview(po.tax_invoice_url, `Tax Invoice #${po.tax_invoice_no}`)} className="flex items-center justify-between bg-emerald-50/60 border border-emerald-200 px-2 py-1 rounded text-[10px] hover:border-emerald-400 transition-colors shadow-3xs w-full text-left">
                                  <span className="font-bold text-emerald-800 flex items-center gap-1 truncate max-w-[130px]">🧾 Tax Inv #{po.tax_invoice_no || 'File'}</span><ExternalLink size={10} className="text-emerald-500 flex-shrink-0" />
                                </button>
                              ) : (
                                <span className="text-[9px] italic text-slate-400 pl-1 block">Tax Inv Pending</span>
                              )}
                            </div>
                          </td>
                          
                          <td className="p-4 align-top text-center">
                            <StatusBadge status={po.status} />
                          </td>
                          
                          {/* ACCOUNTS ACTION & PM MILESTONE GATE */}
                          <td className="p-4 text-center align-top border-l border-slate-100">
                            {isActionablePending ? (
                              isLockedByPmGate ? (
                                <div className="bg-amber-50 border border-amber-200 rounded-lg p-2.5 text-center space-y-1">
                                  <span className="text-[10px] font-black text-amber-800 flex items-center justify-center gap-1">
                                    <Lock size={11} /> PM Gate Locked
                                  </span>
                                  <span className="text-[9px] font-semibold text-amber-700 block leading-tight">
                                    Awaiting PM approval on pending milestone balance
                                  </span>
                                </div>
                              ) : (
                                <div className="space-y-2">
                                  {metrics?.isDueSoon && !metrics?.isOffsetPhase && (
                                    <div className="text-[9px] uppercase tracking-wider bg-amber-100 text-amber-800 font-bold px-2 py-1 rounded animate-pulse shadow-3xs">
                                      ⚠️ Rent Due in {metrics.daysUntilDue} Days
                                    </div>
                                  )}
                                  {metrics?.isOffsetPhase ? (
                                    <Button variant="danger" onClick={() => openDisbursementModal(po)} className="text-[11px] py-2 px-2 bg-rose-600 hover:bg-rose-700 shadow-3xs w-full font-bold flex flex-col items-center justify-center gap-0.5 h-auto">
                                      <AlertOctagon size={12} className="mb-0.5" />
                                      <span>Log Deposit Offset</span>
                                    </Button>
                                  ) : (
                                    <Button variant="primary" onClick={() => openDisbursementModal(po)} className="text-[11px] py-2 px-2 bg-[#0b9c54] hover:bg-emerald-600 shadow-3xs w-full font-bold">
                                      {po.status === 'Balance Approved - Sent to Accounts'
                                        ? "Clear Approved Balance"
                                        : hasPriorPayment
                                        ? "Pay Monthly / Balance"
                                        : "Process Payment"}
                                    </Button>
                                  )}
                                </div>
                              )
                            ) : (
                              <div className="space-y-1.5 text-center flex flex-col items-center">
                                <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-1 rounded-md border border-emerald-200 flex flex-col w-full">
                                  <span className="text-[8px] text-emerald-500 uppercase tracking-widest">UTR / Ref:</span>
                                  {po.utr_no || 'Disbursed'}
                                </span>
                                <span className="text-[9px] font-bold text-slate-500">
                                  Total Paid: ₹{(po.disbursed_amount || po.grand_total).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                </span>
                                {po.payment_advice_url && (
                                  <button onClick={() => handlePreview(po.payment_advice_url, `Payment Receipt - ${po.utr_no}`)} className="text-indigo-600 bg-indigo-50 border border-indigo-100 px-2 py-0.5 rounded hover:text-indigo-800 hover:bg-indigo-100 font-bold text-[10px] flex items-center gap-1 justify-center transition-colors w-full mt-1">
                                    <Download size={10} /> View Receipt
                                  </button>
                                )}
                              </div>
                            )}
                          </td>
                        </tr>

                        {/* EXPANDED PAYMENT LEDGER ROW */}
                        {isExpanded && hasPriorPayment && (
                          <tr className="bg-amber-50/30 border-b-2 border-slate-200">
                            <td colSpan="7" className="p-4 pl-12 pr-12">
                              <div className="bg-white border border-amber-200 p-4 rounded-xl shadow-3xs">
                                <div className="flex items-center space-x-2 text-[10px] font-black uppercase text-amber-600 tracking-wider mb-3">
                                  <Repeat size={14} /> <span>Multi-Payment / Milestone & Offset Audit Ledger</span>
                                </div>
                                <div className="space-y-2">
                                  {paymentLogs.map((log, idx) => (
                                    <div key={idx} className="flex justify-between items-center bg-slate-50 p-2.5 rounded-lg border border-slate-100">
                                      <div className="flex flex-col">
                                        <span className={`font-bold ${(log.remarks || '').includes('offset') ? 'text-rose-600' : 'text-slate-800'}`}>
                                          {(log.remarks || '').split(' | ')[0]}
                                        </span>
                                        <span className="text-[9px] font-mono text-slate-400 mt-0.5">Processed by {log.user_name} on {log.timestamp}</span>
                                      </div>
                                      {log.remarks && log.remarks.includes('Proof File:') && (
                                        <button 
                                          onClick={() => handlePreview(log.remarks.split('Proof File: ')[1], `Payment Advice`)} 
                                          className="text-[10px] font-bold text-indigo-600 bg-indigo-50 hover:bg-indigo-100 px-2 py-1 rounded border border-indigo-100 flex items-center gap-1"
                                        >
                                          <Paperclip size={10} /> View Bank Receipt
                                        </button>
                                      )}
                                    </div>
                                  ))}
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* 🎯 DISBURSEMENT & TDS MODAL */}
      {selectedPo && (() => {
        const metrics = getLeaseMetrics(selectedPo);
        const isFirstPayment = !selectedPo.disbursed_amount || selectedPo.disbursed_amount === 0;
        return (
          <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 sm:p-6 animate-in fade-in duration-200">
            <div className="bg-white rounded-2xl shadow-2xl max-w-lg w-full border border-slate-200 overflow-hidden flex flex-col max-h-[90vh]">
              
              {/* Modal Header */}
              <div className={`p-4 sm:p-5 text-white flex justify-between items-center shrink-0 shadow-sm z-10 ${metrics?.isOffsetPhase ? 'bg-rose-700' : 'bg-[#2c2a57]'}`}>
                <div className="flex items-center space-x-2.5">
                  <div className="bg-white/20 p-1.5 rounded-lg">
                    {metrics?.isOffsetPhase ? <AlertOctagon size={18} className="text-rose-200" /> : <Landmark size={18} className="text-emerald-400" />}
                  </div>
                  <h3 className="font-extrabold text-sm sm:text-base uppercase tracking-wider">
                    {metrics?.isOffsetPhase ? 'Execute Deposit Offset' : 'Execute Bank Disbursement'}
                  </h3>
                </div>
                <button onClick={() => setSelectedPo(null)} className="text-slate-300 hover:text-white bg-white/10 p-1 rounded-full transition-colors">
                  <X size={18} />
                </button>
              </div>
              
              {/* Modal Body */}
              <div className="p-5 sm:p-6 space-y-5 overflow-y-auto custom-scrollbar flex-1">
                
                {alert && (
                  <div className={`p-3 rounded-lg text-xs font-bold flex items-center gap-2 ${alert.type === 'success' ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-rose-50 text-rose-800 border border-rose-200'}`}>
                    {alert.type === 'success' ? <CheckCircle2 size={16} /> : <AlertCircle size={16} />}
                    <span>{alert.message}</span>
                  </div>
                )}

                {/* DEPOSIT OFFSET CRITICAL BANNER */}
                {metrics?.isOffsetPhase && (
                  <div className="bg-rose-50 border border-rose-300 rounded-xl p-4 flex gap-3 items-start shadow-sm mb-2">
                    <AlertOctagon className="text-rose-600 shrink-0 mt-0.5" size={24} />
                    <div>
                      <h4 className="text-rose-800 font-black text-sm uppercase tracking-wider mb-1">Deposit Offset Period Active</h4>
                      <p className="text-rose-700 text-xs font-semibold leading-relaxed">
                        Do not release cash. Adjust this month's rent against the ₹{selectedPo.security_deposit_amount.toLocaleString('en-IN')} Security Deposit held by the vendor.
                      </p>
                    </div>
                  </div>
                )}

                {/* INITIAL DISBURSEMENT MATH BANNER */}
                {!metrics?.isOffsetPhase && isFirstPayment && metrics?.deposit > 0 && (
                  <div className="bg-indigo-50 border border-indigo-200 rounded-xl p-3 flex gap-3 items-center shadow-sm mb-2 mt-2">
                    <Calculator className="text-indigo-600 shrink-0" size={20} />
                    <div>
                      <h4 className="text-indigo-900 font-black text-[11px] uppercase tracking-wider">Initial Payment Auto-Calculation</h4>
                      <p className="text-indigo-700 text-[10px] font-semibold mt-0.5 leading-tight">
                        Payable amount includes 1st Month Rent (₹{(parseFloat(selectedPo.monthly_rate) || calculatePayableNow(selectedPo.payment_terms, selectedPo.grand_total, selectedPo.advance_percentage)).toLocaleString('en-IN')}) + Security Deposit (₹{metrics.deposit.toLocaleString('en-IN')}).
                      </p>
                    </div>
                  </div>
                )}

                {/* FINANCIAL SUMMARY BANNER */}
                <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 space-y-3 text-xs shadow-3xs">
                  <div className="flex justify-between items-center border-b border-slate-200/60 pb-2">
                    <span className="font-bold text-slate-500 uppercase tracking-widest text-[9px]">PO Number:</span> 
                    <span className="font-mono font-black text-[#2c2a57] text-sm bg-white px-2 py-0.5 rounded border border-slate-200">{selectedPo.po_number}</span>
                  </div>
                  
                  <div className="grid grid-cols-2 gap-3 pt-1">
                    <div className="bg-white p-2.5 rounded-lg border border-slate-200 shadow-3xs flex flex-col justify-center">
                      <span className="text-[9px] font-bold text-slate-400 uppercase">Total PO Value</span>
                      <span className="font-mono font-bold text-slate-800 text-sm mt-0.5">₹{selectedPo.grand_total.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
                    </div>
                    
                    <div className="bg-indigo-50 p-2.5 rounded-lg border border-indigo-200 shadow-3xs flex flex-col justify-center">
                      <span className="text-[9px] font-bold text-indigo-500 uppercase">Payment Terms</span>
                      <span className="font-bold text-indigo-900 text-[10px] mt-0.5 line-clamp-2 leading-tight">{selectedPo.payment_terms || '100% Payable'}</span>
                    </div>
                    
                    <div className={`col-span-2 p-3 rounded-lg shadow-3xs flex justify-between items-center border ${metrics?.isOffsetPhase ? 'bg-rose-100 border-rose-300' : 'bg-emerald-50 border-emerald-200'}`}>
                      <span className={`text-xs font-bold uppercase ${metrics?.isOffsetPhase ? 'text-rose-800' : 'text-emerald-800'}`}>Remaining Balance Pending:</span>
                      <span className={`font-mono font-black text-lg ${metrics?.isOffsetPhase ? 'text-rose-700' : 'text-emerald-700'}`}>₹{(selectedPo.remaining_balance || selectedPo.grand_total).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
                    </div>
                  </div>
                </div>

                {/* Form Fields & TDS Setup */}
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-1 col-span-2 sm:col-span-1">
                      <label className="text-[11px] font-bold text-slate-500 uppercase flex items-center gap-1">
                        <DollarSign size={12}/> {metrics?.isOffsetPhase ? 'Offset Amount (₹)' : 'Bank Transfer (₹) *'}
                      </label>
                      <input 
                        type="number" step="0.01" required autoFocus
                        value={disbursedAmount} 
                        onChange={e => setDisbursedAmount(e.target.value)} 
                        placeholder="0.00" 
                        className={`w-full bg-white border rounded-lg px-3 py-2 text-sm font-bold outline-none focus:ring-1 transition-colors ${metrics?.isOffsetPhase ? 'border-rose-300 text-rose-900 focus:border-rose-500 focus:bg-rose-50' : 'border-emerald-300 text-emerald-900 focus:border-emerald-500 focus:bg-emerald-50'}`}
                      />
                    </div>
                    <div className="space-y-1 col-span-2 sm:col-span-1">
                      <label className="text-[11px] font-bold text-slate-500 uppercase flex items-center gap-1"><Calculator size={12}/> TDS Deducted (₹)</label>
                      <input 
                        type="number" step="0.01"
                        value={tdsAmount} 
                        onChange={e => setTdsAmount(e.target.value)} 
                        placeholder="Tax withheld (Optional)" 
                        className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-sm font-bold text-slate-900 outline-none focus:border-indigo-500 focus:bg-indigo-50"
                      />
                    </div>
                  </div>

                  {/* LIVE MATH PREVIEW */}
                  <div className="bg-slate-100 p-3 rounded-lg border border-slate-200 space-y-1.5 mt-2 mb-2">
                    <div className="flex justify-between text-[11px] text-slate-600 font-bold">
                      <span>Current Outstanding Balance:</span>
                      <span className="font-mono">₹{(selectedPo.remaining_balance || selectedPo.grand_total).toLocaleString('en-IN', {minimumFractionDigits: 2})}</span>
                    </div>
                    <div className={`flex justify-between text-[11px] font-black ${metrics?.isOffsetPhase ? 'text-rose-600' : 'text-emerald-700'}`}>
                      <span>Total Value Cleared ({metrics?.isOffsetPhase ? 'Offset' : 'Transfer'} + TDS):</span>
                      <span className="font-mono">- ₹{((parseFloat(disbursedAmount)||0) + (parseFloat(tdsAmount)||0)).toLocaleString('en-IN', {minimumFractionDigits: 2})}</span>
                    </div>
                    <div className="flex justify-between text-[12px] text-[#2c2a57] font-black pt-1 border-t border-slate-300">
                      <span>New Outstanding Balance:</span>
                      <span className="font-mono">₹{Math.max(0, (selectedPo.remaining_balance || selectedPo.grand_total) - ((parseFloat(disbursedAmount)||0) + (parseFloat(tdsAmount)||0))).toLocaleString('en-IN', {minimumFractionDigits: 2})}</span>
                    </div>
                  </div>

                  <div className="space-y-1 mt-2">
                    <Input 
                      label={metrics?.isOffsetPhase ? "Adjustment Reference Number (Optional)" : "Bank UTR / Reference Number (Optional — Leave blank if temporary)"} 
                      value={utrNo} 
                      onChange={e => setUtrNo(e.target.value)} 
                      placeholder="Optional — e.g. UTR1234567890AX" 
                      className="font-mono text-sm uppercase"
                    />
                  </div>
                  
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <Input 
                      label="Execution Date *" 
                      type="date"
                      required
                      value={paymentDate} 
                      onChange={e => setPaymentDate(e.target.value)} 
                    />
                  </div>
                  
                  <Input 
                    label="Notes / Ledger Remarks" 
                    value={paymentRemark} 
                    onChange={e => setPaymentRemark(e.target.value)} 
                    placeholder="e.g. RTGS Payment via HDFC Bank / Offset adjusted..." 
                  />
                  
                  {!metrics?.isOffsetPhase && (
                    <div className="bg-indigo-50/50 p-3 rounded-xl border border-indigo-100/50 space-y-2">
                      <label className="text-[10px] font-extrabold text-indigo-800 uppercase tracking-widest flex items-center gap-1.5">
                        <Paperclip size={12} /> Attach Bank Transfer Advice (Optional)
                      </label>
                      <input 
                        type="file" 
                        accept=".pdf,.png,.jpg,.jpeg"
                        onChange={e => setPaymentFile(e.target.files[0])}
                        className="w-full text-xs file:mr-3 file:py-1.5 file:px-4 file:rounded-lg file:border-0 file:text-[10px] file:font-black file:uppercase file:tracking-wider file:bg-indigo-600 file:text-white hover:file:bg-indigo-700 bg-white border border-slate-200 rounded-lg p-1 text-slate-500 transition-all cursor-pointer shadow-3xs"
                      />
                      {paymentFile && (
                        <p className="text-[10px] font-bold text-emerald-600 pt-1 flex items-center gap-1">
                          <CheckCircle2 size={12} /> {paymentFile.name} selected.
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </div>
              
              {/* Modal Footer */}
              <div className="p-4 sm:p-5 bg-slate-50 border-t border-slate-200 flex justify-end space-x-3 shrink-0">
                <Button variant="ghost" onClick={() => setSelectedPo(null)} disabled={submitting} className="px-5 text-xs font-bold">
                  Cancel
                </Button>
                <Button 
                  variant="primary" 
                  onClick={handleDisbursementSubmit} 
                  disabled={submitting || ((parseFloat(disbursedAmount)||0) + (parseFloat(tdsAmount)||0)) <= 0} 
                  className={`px-6 py-2 shadow-sm text-xs ${metrics?.isOffsetPhase ? 'bg-rose-600 hover:bg-rose-700' : 'bg-[#0b9c54] hover:bg-emerald-600'}`}
                >
                  {submitting ? "Processing..." : (metrics?.isOffsetPhase ? "Log Formal Offset" : "Mark Disbursed")}
                </Button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}