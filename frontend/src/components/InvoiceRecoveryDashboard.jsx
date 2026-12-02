// src/components/InvoiceRecoveryDashboard.jsx
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import axios from 'axios';
import { 
  FileText, CheckCircle2, AlertCircle, Clock, 
  Send, Landmark, Download, FileOutput, ExternalLink, X, Search,
  Building2, User, ShieldCheck
} from 'lucide-react';
import { Card, Input, Button, StatusBadge } from './ui/SharedUI';

const API_BASE_URL = "https://aarvi-procure-system.onrender.com/api";

export default function InvoiceRecoveryDashboard({ currentUser }) {
  const storedSession = localStorage.getItem('aarvi_session') || sessionStorage.getItem('aarvi_session');
  const sessionUser = storedSession ? JSON.parse(storedSession) : {};
  const activeUser = currentUser || sessionUser;
  const currentUserId = activeUser?.id || '';
  const currentUserRole = activeUser?.role || '';

  // Roles allowed to submit client invoice numbers and mark funds recovered
  const canExecuteRecoveryActions = [
    'Invoice Team',
    'Accounts',
    'Accounts Executive',
    'Finance Manager',
    'Admin'
  ].includes(currentUserRole);

  const [activeTab, setActiveTab] = useState('pending_invoicing'); // 'pending_invoicing' | 'pending_recovery'
  const [pendingInvoicing, setPendingInvoicing] = useState([]);
  const [pendingRecovery, setPendingRecovery] = useState([]);
  const [registeredProjects, setRegisteredProjects] = useState([]);
  
  const [loading, setLoading] = useState(false);
  const [alert, setAlert] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [projectFilter, setProjectFilter] = useState('ALL');
  const [pmFilter, setPmFilter] = useState('ALL');
  
  const [invoiceForms, setInvoiceForms] = useState({});
  const [previewDoc, setPreviewDoc] = useState(null);

  const fetchQueues = useCallback(async () => {
    setLoading(true);
    try {
      const res = await axios.get(`${API_BASE_URL}/expenses/invoice-queue`, {
        params: {
          user_id: currentUserId || undefined,
          user_role: currentUserRole || undefined
        }
      });
      setPendingInvoicing(Array.isArray(res.data?.pending_invoicing) ? res.data.pending_invoicing : []);
      setPendingRecovery(Array.isArray(res.data?.pending_recovery) ? res.data.pending_recovery : []);
    } catch (err) {
      console.error("Failed to load invoice queues", err);
    } finally {
      setLoading(false);
    }
  }, [currentUserId, currentUserRole]);

  const fetchProjectsDirectory = useCallback(async () => {
    try {
      const res = await axios.get(`${API_BASE_URL}/projects`);
      if (Array.isArray(res.data)) {
        setRegisteredProjects(res.data);
      }
    } catch (err) {
      console.error("Failed to load registered projects", err);
    }
  }, []);

  useEffect(() => {
    fetchQueues();
    fetchProjectsDirectory();
  }, [fetchQueues, fetchProjectsDirectory]);

  const resolveProjectName = useCallback((code, existingName) => {
    if (existingName && existingName.trim()) return existingName;
    const match = registeredProjects.find(p => p.project_code === code);
    return match ? match.project_name : '';
  }, [registeredProjects]);

  const handlePreviewFile = (url, title) => {
    if (!url) return;
    let fullUrl = url.startsWith('/') ? `https://aarvi-procure-system.onrender.com${url}` : url;
    setPreviewDoc({ url: fullUrl, title });
  };

  const handleInvoiceSubmit = async (claimId) => {
    const invoiceNo = invoiceForms[claimId];
    if (!invoiceNo || !invoiceNo.trim()) {
      return setAlert({ type: 'error', message: 'Client Invoice Number is required.' });
    }
    setLoading(true);
    setAlert(null);
    try {
      await axios.put(`${API_BASE_URL}/expenses/${claimId}/invoice`, {
        client_invoice_no: invoiceNo.trim()
      });
      setAlert({ type: 'success', message: `Invoice ${invoiceNo.trim()} logged successfully. Moved to Recovery Queue.` });
      setInvoiceForms(prev => {
        const newState = { ...prev };
        delete newState[claimId];
        return newState;
      });
      fetchQueues();
    } catch (error) {
      setAlert({ type: 'error', message: 'Failed to log client invoice.' });
    } finally {
      setLoading(false);
    }
  };

  const handleMarkRecovered = async (claimId) => {
    if (!window.confirm("Are you sure you want to mark these funds as officially recovered from the client? This closes the loop.")) return;
    setLoading(true);
    setAlert(null);
    try {
      await axios.put(`${API_BASE_URL}/expenses/${claimId}/recover`);
      setAlert({ type: 'success', message: 'Funds marked as recovered! Loop successfully closed.' });
      fetchQueues();
    } catch (error) {
      setAlert({ type: 'error', message: 'Failed to process recovery status.' });
    } finally {
      setLoading(false);
    }
  };

  // Dynamic Project & Project Manager filter options derived from loaded queues + project registry
  const allQueueClaims = useMemo(() => [...pendingInvoicing, ...pendingRecovery], [pendingInvoicing, pendingRecovery]);

  const projectOptions = useMemo(() => {
    const map = new Map();
    if (currentUserRole !== 'Project Manager') {
      registeredProjects.forEach(p => {
        if (p.project_code) map.set(p.project_code, p.project_name || '');
      });
    }
    allQueueClaims.forEach(c => {
      if (c.project_code) {
        const resolved = resolveProjectName(c.project_code, c.project_name);
        if (!map.has(c.project_code) || (!map.get(c.project_code) && resolved)) {
          map.set(c.project_code, resolved);
        }
      }
    });
    return Array.from(map.entries()).map(([code, name]) => ({ code, name }));
  }, [registeredProjects, allQueueClaims, currentUserRole, resolveProjectName]);

  const pmOptions = useMemo(() => {
    const set = new Set();
    allQueueClaims.forEach(c => {
      if (c.project_manager_name && c.project_manager_name.trim()) {
        set.add(c.project_manager_name.trim());
      }
    });
    return Array.from(set).sort();
  }, [allQueueClaims]);

  const matchesFilters = useCallback((c, includeInvoiceNo = false) => {
    const q = searchQuery.toLowerCase();
    const pName = resolveProjectName(c.project_code, c.project_name);

    const matchesSearch =
      (c.claim_number || '').toLowerCase().includes(q) ||
      (c.project_code || '').toLowerCase().includes(q) ||
      pName.toLowerCase().includes(q) ||
      (c.emp_name || '').toLowerCase().includes(q) ||
      (c.emp_code || '').toLowerCase().includes(q) ||
      (c.vendor_name || '').toLowerCase().includes(q) ||
      (c.vendor_invoice_no || '').toLowerCase().includes(q) ||
      (includeInvoiceNo && (c.client_invoice_no || '').toLowerCase().includes(q));

    const matchesProject = projectFilter === 'ALL' || c.project_code === projectFilter;
    const matchesPm = pmFilter === 'ALL' || (c.project_manager_name || '') === pmFilter;

    return matchesSearch && matchesProject && matchesPm;
  }, [searchQuery, projectFilter, pmFilter, resolveProjectName]);

  const filteredInvoicing = useMemo(
    () => pendingInvoicing.filter(c => matchesFilters(c, false)),
    [pendingInvoicing, matchesFilters]
  );

  const filteredRecovery = useMemo(
    () => pendingRecovery.filter(c => matchesFilters(c, true)),
    [pendingRecovery, matchesFilters]
  );

  const totalInvoicingValue = useMemo(
    () => filteredInvoicing.reduce((sum, item) => sum + (Number(item.total_amount) || 0), 0),
    [filteredInvoicing]
  );

  const totalRecoveryValue = useMemo(
    () => filteredRecovery.reduce((sum, item) => sum + (Number(item.total_amount) || 0), 0),
    [filteredRecovery]
  );

  const formatUtrBadge = (utr) => {
    if (!utr || utr === 'DISBURSED-PENDING-UTR') return 'Disbursed (UTR Pending)';
    return utr;
  };

  return (
    <div className="space-y-6 relative pb-10 px-1 sm:px-2 md:px-4 lg:px-0">
      {/* 🎯 DOCUMENT PREVIEWER */}
      {previewDoc && (
        <div className="fixed inset-0 z-[100] bg-slate-900/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6 animate-in fade-in duration-200" onClick={() => setPreviewDoc(null)}>
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-5xl h-[85vh] flex flex-col overflow-hidden relative" onClick={(e) => e.stopPropagation()}>
            <div className="bg-[#2c2a57] p-4 text-white flex justify-between items-center shrink-0 z-10">
              <div className="flex items-center gap-2">
                <FileText size={18} className="text-indigo-300" />
                <h3 className="font-extrabold text-xs sm:text-sm uppercase tracking-wider truncate">{previewDoc.title}</h3>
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
                <iframe src={previewDoc.url} className="w-full h-full border-0" title="Document Preview" />
              )}
            </div>
          </div>
        </div>
      )}

      {/* HEADER & METRICS */}
      <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center border-b border-slate-200 pb-5 gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl md:text-2xl font-extrabold text-[#2c2a57] tracking-tight">Client Invoice & Recovery Ledger</h1>
            {currentUserRole === 'Project Manager' && (
              <span className="text-[10px] font-black uppercase tracking-wider bg-indigo-50 text-indigo-700 border border-indigo-200 px-2.5 py-0.5 rounded-full">
                My Projects Scope
              </span>
            )}
          </div>
          <p className="text-xs md:text-sm text-slate-500 font-medium mt-1">
            Track billable employee and vendor expenses, generate client invoices, and monitor funds recovery.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-3 w-full lg:w-auto">
          <div className="bg-amber-50 border border-amber-200 px-4 py-2.5 rounded-xl text-left lg:text-right">
            <p className="text-[10px] font-bold text-amber-600 uppercase tracking-widest">Pending Invoicing</p>
            <p className="text-base sm:text-lg font-black text-amber-900 mt-0.5">₹{totalInvoicingValue.toLocaleString('en-IN')}</p>
          </div>
          <div className="bg-emerald-50 border border-emerald-200 px-4 py-2.5 rounded-xl text-left lg:text-right">
            <p className="text-[10px] font-bold text-emerald-600 uppercase tracking-widest">Pending Recovery</p>
            <p className="text-base sm:text-lg font-black text-emerald-900 mt-0.5">₹{totalRecoveryValue.toLocaleString('en-IN')}</p>
          </div>
        </div>
      </div>

      {alert && (
        <div className={`p-4 rounded-xl flex items-center space-x-3 border shadow-sm ${alert.type === 'success' ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-rose-50 border-rose-200 text-rose-800'}`}>
          {alert.type === 'success' ? <CheckCircle2 size={18} className="flex-shrink-0" /> : <AlertCircle size={18} className="flex-shrink-0" />}
          <span className="font-semibold text-xs md:text-sm">{alert.message}</span>
        </div>
      )}

      {/* TABS + SEARCH + PROJECT FILTER + PM FILTER */}
      <div className="bg-slate-50 p-3 rounded-xl border border-slate-200 space-y-3">
        <div className="flex flex-col lg:flex-row justify-between items-stretch lg:items-center gap-3">
          <div className="flex w-full lg:w-auto p-1 bg-white rounded-lg border border-slate-200 shadow-3xs overflow-x-auto">
            <Button 
              variant={activeTab === 'pending_invoicing' ? 'primary' : 'ghost'} 
              onClick={() => setActiveTab('pending_invoicing')} 
              className="text-[11px] md:text-xs py-2 px-3 sm:px-4 whitespace-nowrap flex-1"
            >
              <FileOutput size={14} className="mr-1.5 inline" /> Pending Invoicing ({filteredInvoicing.length})
            </Button>
            <Button 
              variant={activeTab === 'pending_recovery' ? 'primary' : 'ghost'} 
              onClick={() => setActiveTab('pending_recovery')} 
              className="text-[11px] md:text-xs py-2 px-3 sm:px-4 whitespace-nowrap flex-1"
            >
              <Landmark size={14} className="mr-1.5 inline" /> Pending Recovery ({filteredRecovery.length})
            </Button>
          </div>

          <div className={`grid grid-cols-1 ${currentUserRole === 'Project Manager' ? 'sm:grid-cols-2' : 'sm:grid-cols-3'} gap-2.5 w-full lg:w-auto lg:min-w-[560px]`}>
            {/* Search Input */}
            <div className="relative">
              <Search className="absolute left-3 top-2.5 text-slate-400" size={15} />
              <input 
                type="text" 
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search Claim, Project, Emp/Vendor..." 
                className="w-full bg-white border border-slate-200 rounded-lg pl-9 pr-3 py-2 text-xs text-slate-800 outline-none focus:border-indigo-400 shadow-3xs"
              />
            </div>

            {/* Project Filter */}
            <select
              value={projectFilter}
              onChange={(e) => setProjectFilter(e.target.value)}
              className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs font-semibold text-slate-700 outline-none focus:border-indigo-400 shadow-3xs"
            >
              <option value="ALL">All Projects</option>
              {projectOptions.map(p => (
                <option key={p.code} value={p.code}>
                  {p.code}{p.name ? ` — ${p.name}` : ''}
                </option>
              ))}
            </select>

            {/* Project Manager Filter (Shown for organization-wide roles) */}
            {currentUserRole !== 'Project Manager' && (
              <select
                value={pmFilter}
                onChange={(e) => setPmFilter(e.target.value)}
                className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs font-semibold text-slate-700 outline-none focus:border-indigo-400 shadow-3xs"
              >
                <option value="ALL">All Project Managers</option>
                {pmOptions.map(pm => (
                  <option key={pm} value={pm}>{pm}</option>
                ))}
              </select>
            )}
          </div>
        </div>
      </div>

      {/* 🎯 TAB 1: PENDING INVOICING */}
      {activeTab === 'pending_invoicing' && (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5 animate-in fade-in">
          {filteredInvoicing.length === 0 ? (
            <div className="col-span-full p-10 sm:p-12 text-center text-slate-400 border-2 border-dashed border-slate-200 rounded-xl bg-white text-xs sm:text-sm">
              No billable claims are currently pending client invoicing for the selected filter.
            </div>
          ) : (
            filteredInvoicing.map(claim => {
              const isVendor = claim.expense_type === 'Vendor' || (claim.emp_code && String(claim.emp_code).startsWith('VND-'));
              const pName = resolveProjectName(claim.project_code, claim.project_name);

              return (
                <Card key={claim.id} className="p-0 overflow-hidden border-amber-200 shadow-sm flex flex-col justify-between bg-white">
                  <div>
                    <div className="bg-amber-50 p-3 border-b border-amber-100 flex justify-between items-center gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono font-black text-amber-900 text-xs">{claim.claim_number}</span>
                        <span className={`text-[9px] font-black uppercase px-1.5 py-0.5 rounded flex items-center gap-1 ${isVendor ? 'bg-slate-800 text-white' : 'bg-indigo-100 text-indigo-700'}`}>
                          {isVendor ? <Building2 size={10} /> : <User size={10} />}
                          {isVendor ? 'Vendor' : 'Employee'}
                        </span>
                      </div>
                      <span className="text-[9px] font-bold uppercase text-amber-700 bg-amber-100 px-2 py-0.5 rounded-full border border-amber-200 truncate max-w-[130px]">
                        {claim.expense_category}
                      </span>
                    </div>

                    <div className="p-4 space-y-4">
                      <div>
                        <h3 className="font-black text-[#2c2a57] text-sm sm:text-base leading-snug">
                          {claim.project_code}{pName ? ` — ${pName}` : ''}
                        </h3>
                        {isVendor ? (
                          <p className="text-xs text-slate-600 font-semibold mt-0.5">
                            Vendor: {claim.vendor_name || claim.emp_name} ({claim.vendor_invoice_no || String(claim.emp_code || '').replace('VND-', '')})
                          </p>
                        ) : (
                          <p className="text-xs text-slate-500 font-medium mt-0.5">
                            Employee: {claim.emp_name} ({claim.emp_code})
                          </p>
                        )}
                        {claim.project_manager_name && (
                          <p className="text-[10px] text-slate-500 font-bold mt-1 flex items-center gap-1">
                            <ShieldCheck size={12} className="text-[#0b9c54]" /> PM: {claim.project_manager_name}
                          </p>
                        )}
                      </div>
                      
                      <div className="bg-slate-50 p-3 rounded-lg border border-slate-200 flex justify-between items-center gap-2">
                        <div>
                          <p className="text-[9px] font-bold text-slate-400 uppercase tracking-widest mb-0.5">Claim Amount</p>
                          <p className="font-mono font-black text-slate-900 text-sm sm:text-base">
                            ₹{Number(claim.total_amount || 0).toLocaleString('en-IN')}
                          </p>
                        </div>
                        <button 
                          onClick={() => handlePreviewFile(claim.receipt_url, `Receipt: ${claim.claim_number}`)} 
                          className="text-[10px] font-bold text-indigo-600 bg-indigo-50 hover:bg-indigo-100 px-2.5 py-1.5 rounded flex items-center gap-1 border border-indigo-100 transition-colors shrink-0"
                        >
                          <ExternalLink size={12} /> View Receipt
                        </button>
                      </div>

                      <div className="space-y-1.5">
                        <p className="text-[9px] font-bold text-emerald-600 uppercase tracking-widest flex items-center gap-1">
                          <CheckCircle2 size={12}/> {isVendor ? 'Disbursed to Vendor:' : 'Paid to Employee via NEFT:'}
                        </p>
                        <p className="text-xs font-mono font-medium text-slate-600 bg-slate-100 px-2 py-1 rounded inline-block border border-slate-200 break-all">
                          {formatUtrBadge(claim.neft_utr)} ({claim.paid_date || 'N/A'})
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="p-4 pt-3 border-t border-slate-100 bg-slate-50/50 space-y-2">
                    {canExecuteRecoveryActions ? (
                      <>
                        <p className="text-[10px] font-black uppercase text-[#2c2a57] tracking-widest">Generate Client Bill</p>
                        <div className="flex gap-2">
                          <input 
                            type="text" 
                            value={invoiceForms[claim.id] || ''}
                            onChange={(e) => setInvoiceForms(prev => ({ ...prev, [claim.id]: e.target.value }))}
                            placeholder="Enter Client Invoice No..." 
                            className="w-full text-xs px-3 py-2 border border-slate-200 rounded-lg outline-none focus:border-amber-400 shadow-3xs bg-white"
                          />
                          <Button 
                            variant="primary" 
                            onClick={() => handleInvoiceSubmit(claim.id)} 
                            disabled={loading} 
                            className="px-4 bg-amber-500 hover:bg-amber-600 shadow-sm text-xs shrink-0"
                          >
                            <Send size={14}/>
                          </Button>
                        </div>
                      </>
                    ) : (
                      <div className="flex items-center justify-between text-[11px] font-bold text-amber-800 bg-amber-50 border border-amber-200 px-3 py-2 rounded-lg">
                        <span className="flex items-center gap-1.5"><Clock size={13} /> Pending Client Billing</span>
                        <span className="text-[9px] uppercase tracking-wider text-amber-600">Invoice Desk Queue</span>
                      </div>
                    )}
                  </div>
                </Card>
              );
            })
          )}
        </div>
      )}

      {/* 🎯 TAB 2: PENDING RECOVERY */}
      {activeTab === 'pending_recovery' && (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5 animate-in fade-in">
          {filteredRecovery.length === 0 ? (
            <div className="col-span-full p-10 sm:p-12 text-center text-slate-400 border-2 border-dashed border-slate-200 rounded-xl bg-white text-xs sm:text-sm">
              No invoices are currently pending recovery from clients for the selected filter.
            </div>
          ) : (
            filteredRecovery.map(claim => {
              const isVendor = claim.expense_type === 'Vendor' || (claim.emp_code && String(claim.emp_code).startsWith('VND-'));
              const pName = resolveProjectName(claim.project_code, claim.project_name);

              return (
                <Card key={claim.id} className="p-0 overflow-hidden border-emerald-200 shadow-sm relative flex flex-col justify-between bg-white">
                  {/* Status Ribbon */}
                  <div className="absolute top-3 -right-6 rotate-45 bg-amber-500 text-white text-[8px] font-black uppercase py-0.5 px-8 shadow-sm tracking-widest z-10">
                    Awaiting Funds
                  </div>

                  <div>
                    <div className="bg-emerald-50 p-3 border-b border-emerald-100 flex justify-between items-center gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono font-black text-emerald-900 text-xs">{claim.claim_number}</span>
                        <span className={`text-[9px] font-black uppercase px-1.5 py-0.5 rounded flex items-center gap-1 ${isVendor ? 'bg-slate-800 text-white' : 'bg-indigo-100 text-indigo-700'}`}>
                          {isVendor ? <Building2 size={10} /> : <User size={10} />}
                          {isVendor ? 'Vendor' : 'Employee'}
                        </span>
                      </div>
                      <span className="text-[9px] font-bold uppercase text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded-full border border-emerald-200 mr-8 truncate max-w-[120px]">
                        {claim.expense_category}
                      </span>
                    </div>

                    <div className="p-4 space-y-4">
                      <div>
                        <h3 className="font-black text-[#2c2a57] text-sm sm:text-base leading-snug">
                          {claim.project_code}{pName ? ` — ${pName}` : ''}
                        </h3>
                        {isVendor ? (
                          <p className="text-xs text-slate-600 font-semibold mt-0.5">
                            Vendor: {claim.vendor_name || claim.emp_name} ({claim.vendor_invoice_no || String(claim.emp_code || '').replace('VND-', '')})
                          </p>
                        ) : (
                          <p className="text-xs text-slate-500 font-medium mt-0.5">
                            Employee: {claim.emp_name} ({claim.emp_code})
                          </p>
                        )}
                        {claim.project_manager_name && (
                          <p className="text-[10px] text-slate-500 font-bold mt-1 flex items-center gap-1">
                            <ShieldCheck size={12} className="text-[#0b9c54]" /> PM: {claim.project_manager_name}
                          </p>
                        )}
                      </div>
                      
                      <div className="bg-slate-50 p-3 rounded-lg border border-slate-200 flex justify-between items-center gap-2">
                        <div>
                          <p className="text-[9px] font-bold text-slate-400 uppercase tracking-widest mb-0.5">Amount to Recover</p>
                          <p className="font-mono font-black text-slate-900 text-sm sm:text-base">
                            ₹{Number(claim.total_amount || 0).toLocaleString('en-IN')}
                          </p>
                        </div>
                        <button 
                          onClick={() => handlePreviewFile(claim.receipt_url, `Receipt: ${claim.claim_number}`)} 
                          className="text-[10px] font-bold text-indigo-600 bg-indigo-50 hover:bg-indigo-100 px-2.5 py-1.5 rounded flex items-center gap-1 border border-indigo-100 transition-colors shrink-0"
                        >
                          <ExternalLink size={12} /> View Base Bill
                        </button>
                      </div>

                      <div className="grid grid-cols-2 gap-3 text-xs bg-indigo-50/50 p-3 rounded-lg border border-indigo-100">
                        <div>
                          <span className="text-[9px] font-bold uppercase text-indigo-400 block mb-0.5">Disbursed Date</span>
                          <span className="font-mono font-bold text-indigo-900">{claim.paid_date || 'N/A'}</span>
                        </div>
                        <div>
                          <span className="text-[9px] font-bold uppercase text-indigo-400 block mb-0.5">Client Invoice No.</span>
                          <span className="font-mono font-black text-indigo-900 break-all">{claim.client_invoice_no}</span>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="p-4 pt-3 border-t border-slate-100 bg-slate-50/50">
                    {canExecuteRecoveryActions ? (
                      <Button 
                        variant="success" 
                        onClick={() => handleMarkRecovered(claim.id)} 
                        disabled={loading} 
                        className="w-full text-xs py-2.5 shadow-md bg-[#0b9c54] hover:bg-emerald-600"
                      >
                        <Landmark size={14} className="mr-1.5"/> Mark Funds Recovered
                      </Button>
                    ) : (
                      <div className="flex items-center justify-between text-[11px] font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-3 py-2 rounded-lg">
                        <span className="flex items-center gap-1.5"><Clock size={13} /> Billed — Awaiting Client Payment</span>
                        <span className="font-mono text-[10px]">{claim.invoiced_date || ''}</span>
                      </div>
                    )}
                  </div>
                </Card>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}