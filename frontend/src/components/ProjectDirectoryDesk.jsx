// src/components/ProjectDirectoryDesk.jsx
import React, { useState, useEffect, useCallback } from 'react';
import axios from 'axios';
import {
  FolderKanban, Search, Lock, CheckCircle2, AlertTriangle, ArrowLeft,
  Wallet, Receipt, ShieldCheck, Repeat, Building2, FileText, Clock,
  Send, XCircle, ExternalLink, X, AlertCircle, Zap
} from 'lucide-react';
import { Card, Button, Input, StatusBadge } from './ui/SharedUI';

const API_BASE_URL = "https://aarvi-procure-system.onrender.com/api";

export default function ProjectDirectoryDesk({ currentUser }) {
  const storedSession = localStorage.getItem('aarvi_session') || sessionStorage.getItem('aarvi_session');
  const activeUser = currentUser || (storedSession ? JSON.parse(storedSession) : {});
  const currentUserId = activeUser.id || null;
  const currentUserName = activeUser.name || "System Operator";
  const currentUserRole = activeUser.role || "Guest";

  const [projects, setProjects] = useState([]);
  const [selectedProjectCode, setSelectedProjectCode] = useState(null);
  const [filterTab, setFilterTab] = useState('ALL'); // 'ALL' | 'ACTIVE' | 'IN_CLOSURE' | 'CLOSED'
  const [searchQuery, setSearchQuery] = useState('');
  const [detailTab, setDetailTab] = useState('pos'); // 'pos' | 'claims' | 'leases'
  const [loading, setLoading] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [alert, setAlert] = useState(null);
  const [previewDoc, setPreviewDoc] = useState(null);

  // Closure Action Inputs
  const [handoverDate, setHandoverDate] = useState(new Date().toISOString().split('T')[0]);
  const [depositNote, setDepositNote] = useState('');
  const [closureRemarks, setClosureRemarks] = useState('');

  const fetchPortfolio = useCallback(async () => {
    setLoading(true);
    try {
      const res = await axios.get(`${API_BASE_URL}/projects/portfolio-summary`, {
        params: { user_id: currentUserId, user_role: currentUserRole }
      });
      if (Array.isArray(res.data)) {
        setProjects(res.data);
      }
    } catch (err) {
      console.error("Failed to fetch project portfolio summary", err);
    } finally {
      setLoading(false);
    }
  }, [currentUserId, currentUserRole]);

  useEffect(() => {
    fetchPortfolio();
  }, [fetchPortfolio]);

  const selectedProject = projects.find(p => p.project_code === selectedProjectCode) || null;

  const canInitiateClosure = ['Site Coordinator', 'Site Manager', 'Purchase Executive', 'Project Manager', 'Admin'].includes(currentUserRole);
  const canPmApprove = ['Project Manager', 'Director', 'Admin'].includes(currentUserRole);
  const canFinalLock = ['Accounts', 'Accounts Executive', 'Finance Manager', 'Director', 'Admin'].includes(currentUserRole);

  const handleRequestClosure = async (e) => {
    e.preventDefault();
    if (!selectedProject) return;
    if (!closureRemarks.trim()) {
      return setAlert({ type: 'error', message: 'Please enter handover / closure notes before submitting.' });
    }
    setActionLoading(true);
    setAlert(null);
    try {
      const originLabel = currentUserRole === 'Purchase Executive' ? 'Purchase Direct Closure' : 'Site Initiated Closure';
      await axios.post(`${API_BASE_URL}/projects/${encodeURIComponent(selectedProject.project_code)}/request-closure`, {
        user_id: currentUserId,
        user_name: currentUserName,
        user_role: currentUserRole,
        origin_source: originLabel,
        handover_date: handoverDate,
        deposit_recovery_notes: depositNote,
        remarks: closureRemarks
      });
      setAlert({
        type: 'success',
        message: `Closure request initiated for ${selectedProject.project_code} (${originLabel}). Routed to Project Manager for Step 2 clearance!`
      });
      setClosureRemarks('');
      setDepositNote('');
      await fetchPortfolio();
    } catch (err) {
      setAlert({ type: 'error', message: err.response?.data?.detail || 'Failed to initiate project closure.' });
    } finally {
      setActionLoading(false);
    }
  };

  const handlePmClosureDecision = async (decision) => {
    if (!selectedProject) return;
    if (decision === 'REJECT' && !closureRemarks.trim()) {
      return setAlert({ type: 'error', message: 'Provide remarks explaining why closure is being placed on hold / returned.' });
    }
    setActionLoading(true);
    setAlert(null);
    try {
      await axios.put(`${API_BASE_URL}/projects/${encodeURIComponent(selectedProject.project_code)}/pm-approve-closure`, {
        user_id: currentUserId,
        user_name: currentUserName,
        user_role: currentUserRole,
        action: decision, // 'APPROVE' or 'REJECT'
        remarks: closureRemarks || 'Site handover & open liabilities verified by Project Manager.'
      });
      setAlert({
        type: 'success',
        message: decision === 'APPROVE'
          ? `Step 2 Cleared! ${selectedProject.project_code} forwarded to Accounts / Director for final financial lock.`
          : `Closure request returned to active state for ${selectedProject.project_code}.`
      });
      setClosureRemarks('');
      await fetchPortfolio();
    } catch (err) {
      setAlert({ type: 'error', message: err.response?.data?.detail || 'Failed to process PM closure decision.' });
    } finally {
      setActionLoading(false);
    }
  };

  const handleFinalizeAndLockProject = async () => {
    if (!selectedProject) return;
    setActionLoading(true);
    setAlert(null);
    try {
      const res = await axios.put(`${API_BASE_URL}/projects/${encodeURIComponent(selectedProject.project_code)}/finalize-closure`, {
        user_id: currentUserId,
        user_name: currentUserName,
        user_role: currentUserRole,
        remarks: closureRemarks || 'Final financial audit complete. Project permanently locked and active leases terminated.'
      });
      setAlert({
        type: 'success',
        message: res.data?.message || `Project ${selectedProject.project_code} is now permanently CLOSED & LOCKED!`
      });
      setClosureRemarks('');
      await fetchPortfolio();
    } catch (err) {
      setAlert({ type: 'error', message: err.response?.data?.detail || 'Failed to finalize project closure.' });
    } finally {
      setActionLoading(false);
    }
  };

  const renderClosureBadge = (status) => {
    switch (status) {
      case 'PROJECT CLOSED':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-black uppercase bg-rose-600 text-white shadow-3xs">
            <Lock size={10} /> PROJECT CLOSED
          </span>
        );
      case 'Closure Requested - Pending PM':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-black uppercase bg-amber-100 text-amber-800 border border-amber-300">
            <Clock size={10} /> Step 2: Pending PM
          </span>
        );
      case 'PM Cleared - Pending Final Closure':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-black uppercase bg-purple-100 text-purple-800 border border-purple-300">
            <ShieldCheck size={10} /> Step 3: Pending Final Lock
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-black uppercase bg-emerald-100 text-emerald-800 border border-emerald-200">
            <CheckCircle2 size={10} /> Active Site
          </span>
        );
    }
  };

  const filteredProjects = projects.filter(p => {
    const matchesSearch =
      !searchQuery.trim() ||
      p.project_code?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      p.project_name?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      p.pm_name?.toLowerCase().includes(searchQuery.toLowerCase());

    if (!matchesSearch) return false;
    if (filterTab === 'ACTIVE') return p.closure_status === 'Active';
    if (filterTab === 'IN_CLOSURE') return ['Closure Requested - Pending PM', 'PM Cleared - Pending Final Closure'].includes(p.closure_status);
    if (filterTab === 'CLOSED') return p.closure_status === 'PROJECT CLOSED';
    return true;
  });

  // Portfolio-wide Rollup Metrics
  const portfolioSpend = projects.reduce((acc, p) => acc + Number(p.total_spend || 0), 0);
  const portfolioPending = projects.reduce((acc, p) => acc + Number(p.pending_balance || 0), 0);
  const portfolioMonthlyRent = projects.reduce((acc, p) => acc + Number(p.active_monthly_rent || 0), 0);
  const inClosureCount = projects.filter(p => ['Closure Requested - Pending PM', 'PM Cleared - Pending Final Closure'].includes(p.closure_status)).length;

  return (
    <div className="space-y-6 pb-12 sm:px-2 md:px-4 lg:px-0">
      {/* UNIVERSAL DOCUMENT PREVIEW MODAL */}
      {previewDoc && (
        <div
          className="fixed inset-0 z-[100] bg-slate-900/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setPreviewDoc(null)}
        >
          <div
            className="bg-white rounded-2xl shadow-2xl w-full max-w-5xl h-[85vh] flex flex-col overflow-hidden"
            onClick={e => e.stopPropagation()}
          >
            <div className="bg-[#2c2a57] p-4 text-white flex justify-between items-center">
              <span className="font-extrabold text-sm uppercase tracking-wider">{previewDoc.title}</span>
              <button onClick={() => setPreviewDoc(null)} className="bg-white/10 hover:bg-white/20 p-1.5 rounded-full">
                <X size={16} />
              </button>
            </div>
            <div className="flex-1 bg-slate-100 overflow-auto">
              {previewDoc.url.match(/\.(jpeg|jpg|gif|png)$/i) ? (
                <div className="p-4 flex justify-center">
                  <img src={previewDoc.url} alt={previewDoc.title} className="max-w-full h-auto rounded-lg" />
                </div>
              ) : (
                <iframe src={previewDoc.url} className="w-full h-full border-0" title={previewDoc.title} />
              )}
            </div>
          </div>
        </div>
      )}

      {/* HEADER */}
      <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center border-b border-slate-200 pb-5 gap-4">
        <div>
          <h1 className="text-xl md:text-2xl font-extrabold text-[#2c2a57] tracking-tight flex items-center gap-2.5">
            <FolderKanban className="text-[#0b9c54]" size={24} />
            Projects 360° & Site Closure Command Center
          </h1>
          <p className="text-xs md:text-sm text-slate-500 font-medium mt-1">
            Inspect live project burn, pending liabilities, reimbursable splits, active leases, and execute 3-step site closures.
          </p>
        </div>

        {selectedProject && (
          <Button
            variant="secondary"
            onClick={() => {
              setSelectedProjectCode(null);
              setAlert(null);
            }}
            className="text-xs py-2 px-4"
          >
            <ArrowLeft size={14} className="mr-1.5 inline" /> Back to All Projects
          </Button>
        )}
      </div>

      {alert && (
        <div className={`p-4 rounded-xl flex items-center space-x-3 border shadow-sm ${
          alert.type === 'success' ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-rose-50 border-rose-200 text-rose-800'
        }`}>
          {alert.type === 'success' ? <CheckCircle2 size={18} className="shrink-0" /> : <AlertCircle size={18} className="shrink-0" />}
          <span className="font-semibold text-xs md:text-sm">{alert.message}</span>
        </div>
      )}

      {/* ===================================================================== */}
      {/* VIEW 1: MASTER PORTFOLIO GRID                                         */}
      {/* ===================================================================== */}
      {!selectedProject ? (
        <div className="space-y-6 animate-in fade-in duration-200">
          {/* PORTFOLIO SUMMARY STRIP */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <Card className="p-4 bg-white border-slate-200">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest block">Total Registered Sites</span>
              <div className="flex justify-between items-baseline mt-1">
                <span className="text-2xl font-black text-[#2c2a57]">{projects.length}</span>
                <span className="text-[11px] font-bold text-emerald-700">
                  {projects.filter(p => p.closure_status === 'Active').length} Active
                </span>
              </div>
            </Card>

            <Card className="p-4 bg-white border-slate-200">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest block">Cumulative Portfolio Spend</span>
              <span className="text-xl font-black font-mono text-[#2c2a57] block mt-1">
                ₹{portfolioSpend.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
              </span>
            </Card>

            <Card className="p-4 bg-white border-slate-200">
              <span className="text-[10px] font-bold text-rose-500 uppercase tracking-widest block">Pending Unpaid Balance</span>
              <span className="text-xl font-black font-mono text-rose-600 block mt-1">
                ₹{portfolioPending.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
              </span>
            </Card>

            <Card className="p-4 bg-white border-slate-200">
              <span className="text-[10px] font-bold text-indigo-500 uppercase tracking-widest block">Active Monthly Lease Burn</span>
              <div className="flex justify-between items-baseline mt-1">
                <span className="text-xl font-black font-mono text-indigo-700">
                  ₹{portfolioMonthlyRent.toLocaleString('en-IN', { maximumFractionDigits: 0 })}/mo
                </span>
                {inClosureCount > 0 && (
                  <span className="text-[10px] font-black bg-amber-100 text-amber-800 px-2 py-0.5 rounded-full">
                    {inClosureCount} In Closure
                  </span>
                )}
              </div>
            </Card>
          </div>

          {/* FILTER TABS & SEARCH */}
          <div className="flex flex-col sm:flex-row justify-between items-stretch sm:items-center gap-3">
            <div className="flex gap-1.5 bg-slate-100 p-1.5 rounded-xl border border-slate-200 overflow-x-auto">
              {[
                { id: 'ALL', label: `All Sites (${projects.length})` },
                { id: 'ACTIVE', label: `Active (${projects.filter(p => p.closure_status === 'Active').length})` },
                { id: 'IN_CLOSURE', label: `In Closure Queue (${inClosureCount})` },
                { id: 'CLOSED', label: `Closed (${projects.filter(p => p.closure_status === 'PROJECT CLOSED').length})` }
              ].map(t => (
                <button
                  key={t.id}
                  onClick={() => setFilterTab(t.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
                    filterTab === t.id ? 'bg-[#2c2a57] text-white shadow-xs' : 'text-slate-600 hover:text-[#2c2a57]'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="relative sm:w-80">
              <Search size={15} className="absolute left-3 top-2.5 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder="Search project code, site, or PM..."
                className="w-full bg-white border border-slate-200 rounded-xl pl-9 pr-3 py-2 text-xs font-semibold text-slate-700 outline-none focus:border-[#2c2a57]"
              />
            </div>
          </div>

          {/* PROJECT CARDS GRID */}
          {loading ? (
            <Card className="p-12 text-center text-slate-400 text-sm bg-white">Loading project financial portfolio...</Card>
          ) : filteredProjects.length === 0 ? (
            <Card className="p-12 text-center text-slate-400 border-dashed border-2 text-sm bg-white">
              No projects match the current filter.
            </Card>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
              {filteredProjects.map(proj => {
                const isClosed = proj.closure_status === 'PROJECT CLOSED';
                return (
                  <Card
                    key={proj.project_code}
                    className={`p-0 overflow-hidden transition-all cursor-pointer hover:shadow-md border ${
                      isClosed
                        ? 'bg-slate-50/80 border-slate-300'
                        : proj.closure_status !== 'Active'
                        ? 'bg-white border-amber-300 ring-1 ring-amber-200'
                        : 'bg-white border-slate-200 hover:border-[#2c2a57]'
                    }`}
                  >
                    <div
                      onClick={() => {
                        setSelectedProjectCode(proj.project_code);
                        setDetailTab('pos');
                        setAlert(null);
                      }}
                      className="p-5 space-y-4"
                    >
                      <div className="flex justify-between items-start gap-2 border-b border-slate-100 pb-3">
                        <div>
                          <span className="font-mono font-black text-xs text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded border border-indigo-100">
                            {proj.project_code}
                          </span>
                          <h3 className="font-extrabold text-[#2c2a57] text-base mt-1.5 leading-snug line-clamp-1">
                            {proj.project_name}
                          </h3>
                          <p className="text-[11px] font-semibold text-slate-500 mt-0.5">
                            PM: <strong className="text-slate-700">{proj.pm_name || 'Assigned PM'}</strong>
                          </p>
                        </div>
                        {renderClosureBadge(proj.closure_status)}
                      </div>

                      <div className="grid grid-cols-2 gap-3 bg-slate-50 p-3 rounded-xl border border-slate-100 text-xs">
                        <div>
                          <span className="text-[9px] font-bold text-slate-400 uppercase block">Total Spend Used</span>
                          <span className="font-mono font-black text-[#2c2a57] text-sm">
                            ₹{Number(proj.total_spend || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}
                          </span>
                        </div>
                        <div>
                          <span className="text-[9px] font-bold text-rose-500 uppercase block">Pending Payable</span>
                          <span className="font-mono font-black text-rose-600 text-sm">
                            ₹{Number(proj.pending_balance || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}
                          </span>
                        </div>
                        <div>
                          <span className="text-[9px] font-bold text-emerald-600 uppercase block">Client Reimbursable</span>
                          <span className="font-mono font-bold text-emerald-700">
                            ₹{Number(proj.reimbursable_spend || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })} ({proj.reimbursable_pct || 0}%)
                          </span>
                        </div>
                        <div>
                          <span className="text-[9px] font-bold text-indigo-600 uppercase block">Active Leases</span>
                          <span className="font-mono font-bold text-indigo-700">
                            {proj.active_leases_count || 0} (₹{Number(proj.active_monthly_rent || 0).toLocaleString('en-IN')}/mo)
                          </span>
                        </div>
                      </div>

                      <div className="flex justify-between items-center pt-1 text-[11px] font-bold text-slate-500">
                        <span>{proj.po_count || 0} POs • {proj.claims_count || 0} Site Claims</span>
                        <span className="text-[#2c2a57] hover:underline">Open 360° Summary &rarr;</span>
                      </div>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        /* =================================================================== */
        /* VIEW 2: SINGLE-PROJECT 360° KPI DASHBOARD & 3-STEP CLOSURE ENGINE   */
        /* =================================================================== */
        <div className="space-y-6 animate-in fade-in duration-200">
          {/* PROJECT BANNER */}
          <Card className="p-5 bg-[#2c2a57] text-white flex flex-col md:flex-row justify-between md:items-center gap-4">
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="font-mono font-black text-xs bg-white/15 px-2.5 py-1 rounded text-emerald-300">
                  {selectedProject.project_code}
                </span>
                {renderClosureBadge(selectedProject.closure_status)}
                {selectedProject.closure_meta?.origin_source && (
                  <span className="text-[10px] font-black uppercase bg-indigo-500/30 border border-indigo-300/30 px-2 py-0.5 rounded">
                    {selectedProject.closure_meta.origin_source}
                  </span>
                )}
              </div>
              <h2 className="text-lg md:text-xl font-black mt-2">{selectedProject.project_name}</h2>
              <p className="text-xs text-slate-300 mt-0.5">
                Project Manager: <strong>{selectedProject.pm_name || 'N/A'}</strong> • {selectedProject.po_count} Purchase Orders • {selectedProject.claims_count} Site Claims
              </p>
            </div>

            {/* 3-STEP PROGRESS PILLS */}
            <div className="flex items-center gap-2 bg-white/10 p-3 rounded-xl border border-white/15 text-[11px] font-bold">
              <div className={`px-2.5 py-1 rounded-lg ${selectedProject.closure_status !== 'Active' ? 'bg-emerald-500 text-white' : 'bg-white/10 text-slate-200'}`}>
                1. Request
              </div>
              <span>&rarr;</span>
              <div className={`px-2.5 py-1 rounded-lg ${
                ['PM Cleared - Pending Final Closure', 'PROJECT CLOSED'].includes(selectedProject.closure_status)
                  ? 'bg-emerald-500 text-white'
                  : selectedProject.closure_status === 'Closure Requested - Pending PM'
                  ? 'bg-amber-400 text-slate-950 animate-pulse'
                  : 'bg-white/10 text-slate-200'
              }`}>
                2. PM Approval
              </div>
              <span>&rarr;</span>
              <div className={`px-2.5 py-1 rounded-lg ${
                selectedProject.closure_status === 'PROJECT CLOSED'
                  ? 'bg-rose-600 text-white'
                  : selectedProject.closure_status === 'PM Cleared - Pending Final Closure'
                  ? 'bg-purple-400 text-slate-950 animate-pulse'
                  : 'bg-white/10 text-slate-200'
              }`}>
                3. Final Lock
              </div>
            </div>
          </Card>

          {/* 6 FINANCIAL & OPERATIONAL KPI CARDS */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <Card className="p-4 bg-white border-slate-200">
              <div className="flex justify-between items-center">
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">1. Total Project Spend (Committed)</span>
                <Wallet size={16} className="text-[#2c2a57]" />
              </div>
              <p className="text-xl font-black font-mono text-[#2c2a57] mt-1.5">
                ₹{Number(selectedProject.total_spend || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">
                POs: ₹{Number(selectedProject.po_spend || 0).toLocaleString('en-IN')} • Claims: ₹{Number(selectedProject.claims_spend || 0).toLocaleString('en-IN')}
              </p>
            </Card>

            <Card className="p-4 bg-white border-slate-200">
              <div className="flex justify-between items-center">
                <span className="text-[10px] font-bold text-emerald-600 uppercase tracking-widest">2. Total Paid / Disbursed</span>
                <CheckCircle2 size={16} className="text-[#0b9c54]" />
              </div>
              <p className="text-xl font-black font-mono text-[#0b9c54] mt-1.5">
                ₹{Number(selectedProject.total_disbursed || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">Actual cash + TDS cleared by Accounts</p>
            </Card>

            <Card className="p-4 bg-white border-slate-200">
              <div className="flex justify-between items-center">
                <span className="text-[10px] font-bold text-rose-600 uppercase tracking-widest">3. Pending Balance Payable</span>
                <AlertTriangle size={16} className="text-rose-500" />
              </div>
              <p className="text-xl font-black font-mono text-rose-600 mt-1.5">
                ₹{Number(selectedProject.pending_balance || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">
                Unpaid POs: ₹{Number(selectedProject.pending_po_balance || 0).toLocaleString('en-IN')} • Unpaid Claims: ₹{Number(selectedProject.pending_claims_balance || 0).toLocaleString('en-IN')}
              </p>
            </Card>

            <Card className="p-4 bg-white border-slate-200">
              <div className="flex justify-between items-center">
                <span className="text-[10px] font-bold text-amber-600 uppercase tracking-widest">4. Client Reimbursable vs Internal</span>
                <Receipt size={16} className="text-amber-600" />
              </div>
              <p className="text-lg font-black font-mono text-emerald-700 mt-1.5">
                ₹{Number(selectedProject.reimbursable_spend || 0).toLocaleString('en-IN')} ({selectedProject.reimbursable_pct || 0}% Billable)
              </p>
              <p className="text-[11px] text-slate-500 mt-1">
                Company Cost: ₹{Number(selectedProject.company_cost_spend || 0).toLocaleString('en-IN')} • Unrecovered Claims: ₹{Number(selectedProject.unrecovered_client_amount || 0).toLocaleString('en-IN')}
              </p>
            </Card>

            <Card className="p-4 bg-white border-slate-200">
              <div className="flex justify-between items-center">
                <span className="text-[10px] font-bold text-purple-600 uppercase tracking-widest">5. Security Deposits Held</span>
                <Building2 size={16} className="text-purple-600" />
              </div>
              <p className="text-xl font-black font-mono text-purple-700 mt-1.5">
                ₹{Number(selectedProject.security_deposits_held || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">Refundable deposits on Guest Houses / Vehicles</p>
            </Card>

            <Card className="p-4 bg-white border-slate-200">
              <div className="flex justify-between items-center">
                <span className="text-[10px] font-bold text-indigo-600 uppercase tracking-widest">6. Active Recurring Monthly Burn</span>
                <Repeat size={16} className="text-indigo-600" />
              </div>
              <p className="text-xl font-black font-mono text-indigo-700 mt-1.5">
                ₹{Number(selectedProject.active_monthly_rent || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}/mo
              </p>
              <p className="text-[11px] text-slate-500 mt-1">
                {selectedProject.active_leases_count || 0} active lease(s) — auto-terminated on Final Lock
              </p>
            </Card>
          </div>

          {/* OPEN-ITEMS AUDIT CHECKLIST & ROLE-AWARE 3-STEP CLOSURE PANEL */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* LEFT: LIVE AUDIT FLAGS */}
            <Card className="lg:col-span-5 p-5 bg-white border-slate-200 space-y-3">
              <h3 className="text-xs font-black uppercase tracking-wider text-[#2c2a57] border-b border-slate-100 pb-2">
                Pre-Closure Readiness Audit
              </h3>
              <div className="space-y-2 text-xs">
                <div className="flex justify-between items-center p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                  <span className="font-semibold text-slate-700">In-Flight Requisitions (Pre-PO)</span>
                  <span className={`font-mono font-black ${selectedProject.open_tickets_count > 0 ? 'text-amber-600' : 'text-emerald-600'}`}>
                    {selectedProject.open_tickets_count} Open
                  </span>
                </div>
                <div className="flex justify-between items-center p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                  <span className="font-semibold text-slate-700">Unpaid Vendor PO Balance</span>
                  <span className={`font-mono font-black ${selectedProject.pending_po_balance > 1 ? 'text-rose-600' : 'text-emerald-600'}`}>
                    ₹{Number(selectedProject.pending_po_balance || 0).toLocaleString('en-IN')}
                  </span>
                </div>
                <div className="flex justify-between items-center p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                  <span className="font-semibold text-slate-700">Pending Site Expense Claims</span>
                  <span className={`font-mono font-black ${selectedProject.pending_claims_count > 0 ? 'text-amber-600' : 'text-emerald-600'}`}>
                    {selectedProject.pending_claims_count} Pending
                  </span>
                </div>
                <div className="flex justify-between items-center p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                  <span className="font-semibold text-slate-700">Active Recurring Rent Contracts</span>
                  <span className="font-mono font-black text-indigo-700">
                    {selectedProject.active_leases_count} Active (Auto-Stops on Lock)
                  </span>
                </div>
              </div>

              {selectedProject.closure_meta?.requested_by_name && (
                <div className="mt-3 p-3 rounded-xl bg-indigo-50/60 border border-indigo-100 text-[11px] space-y-1 text-slate-700">
                  <p>
                    <strong>Step 1 Initiated By:</strong> {selectedProject.closure_meta.requested_by_name} ({selectedProject.closure_meta.requested_by_role}) on {selectedProject.closure_meta.requested_at}
                  </p>
                  {selectedProject.closure_meta.handover_date && (
                    <p><strong>Handover Date:</strong> {selectedProject.closure_meta.handover_date}</p>
                  )}
                  {selectedProject.closure_meta.deposit_recovery_notes && (
                    <p><strong>Deposit Notes:</strong> {selectedProject.closure_meta.deposit_recovery_notes}</p>
                  )}
                  {selectedProject.closure_meta.request_remarks && (
                    <p><strong>Initiator Notes:</strong> {selectedProject.closure_meta.request_remarks}</p>
                  )}
                  {selectedProject.closure_meta.pm_approved_by && (
                    <p className="pt-1 border-t border-indigo-200/60 text-emerald-800">
                      <strong>Step 2 PM Cleared By:</strong> {selectedProject.closure_meta.pm_approved_by} ({selectedProject.closure_meta.pm_approved_at}) — {selectedProject.closure_meta.pm_remarks}
                    </p>
                  )}
                  {selectedProject.closure_meta.finalized_by && (
                    <p className="pt-1 border-t border-indigo-200/60 text-rose-800">
                      <strong>Step 3 Locked By:</strong> {selectedProject.closure_meta.finalized_by} ({selectedProject.closure_meta.finalized_at}) — {selectedProject.closure_meta.final_remarks}
                    </p>
                  )}
                </div>
              )}
            </Card>

            {/* RIGHT: 3-STEP CLOSURE ACTION WORKBENCH */}
            <Card className="lg:col-span-7 p-5 bg-white border-slate-200 flex flex-col justify-between">
              {selectedProject.closure_status === 'PROJECT CLOSED' ? (
                <div className="p-6 text-center space-y-2 bg-rose-50/50 border border-rose-200 rounded-xl my-auto">
                  <Lock size={28} className="mx-auto text-rose-600" />
                  <h3 className="font-black text-rose-900 text-sm uppercase tracking-wider">
                    Project Permanently Closed & Financially Locked
                  </h3>
                  <p className="text-xs text-rose-700 max-w-md mx-auto">
                    All recurring vehicle, guest house, and subscription leases have been terminated. New material requisitions, direct Purchase tickets, and expense claims are blocked for {selectedProject.project_code}.
                  </p>
                </div>
              ) : selectedProject.closure_status === 'Active' ? (
                canInitiateClosure ? (
                  <form onSubmit={handleRequestClosure} className="space-y-4">
                    <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                      <h3 className="text-xs font-black uppercase tracking-wider text-[#2c2a57] flex items-center gap-1.5">
                        <Zap size={15} className="text-[#0b9c54]" />
                        Step 1: Initiate Project Closure ({currentUserRole === 'Purchase Executive' ? 'Purchase Direct' : 'Site Handover'})
                      </h3>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <Input
                        label="Site Handover / Demobilization Date *"
                        type="date"
                        required
                        value={handoverDate}
                        onChange={e => setHandoverDate(e.target.value)}
                      />
                      <Input
                        label="Security Deposit / Lease Off-Hire Note"
                        value={depositNote}
                        onChange={e => setDepositNote(e.target.value)}
                        placeholder="e.g. Guest house keys returned, deposit adjusted..."
                      />
                    </div>
                    <Input
                      label="Closure Justification & Handover Remarks *"
                      required
                      value={closureRemarks}
                      onChange={e => setClosureRemarks(e.target.value)}
                      placeholder="Confirm site demobilization, final vendor bills submitted, and readiness for PM sign-off..."
                    />
                    <div className="flex justify-end pt-1">
                      <Button
                        type="submit"
                        variant="primary"
                        disabled={actionLoading}
                        className="bg-[#2c2a57] hover:bg-slate-800 text-xs py-2.5 px-6"
                      >
                        <Send size={14} className="mr-1.5 inline" />
                        {actionLoading ? 'Submitting Request...' : 'Submit Closure Request to Project Manager'}
                      </Button>
                    </div>
                  </form>
                ) : (
                  <div className="p-6 text-center text-slate-500 text-xs my-auto">
                    This project is currently <strong>Active</strong>. Closure can be initiated by the Site Coordinator, Site Manager, Purchase Executive, or Project Manager.
                  </div>
                )
              ) : selectedProject.closure_status === 'Closure Requested - Pending PM' ? (
                canPmApprove ? (
                  <div className="space-y-4">
                    <div className="border-b border-amber-200 pb-2">
                      <h3 className="text-xs font-black uppercase tracking-wider text-amber-900">
                        Step 2: Project Manager Handover Verification
                      </h3>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        Verify open PO balances, site claims, and deposit adjustments above before forwarding to Accounts / Director for final lock.
                      </p>
                    </div>
                    <Input
                      label="Project Manager Review Remarks"
                      value={closureRemarks}
                      onChange={e => setClosureRemarks(e.target.value)}
                      placeholder="Add PM handover verification notes (mandatory if returning/holding)..."
                    />
                    <div className="flex flex-col sm:flex-row justify-end gap-2.5">
                      <Button
                        type="button"
                        variant="danger"
                        disabled={actionLoading}
                        onClick={() => handlePmClosureDecision('REJECT')}
                        className="text-xs py-2.5 px-5"
                      >
                        <XCircle size={14} className="mr-1.5 inline" /> Hold / Return to Active
                      </Button>
                      <Button
                        type="button"
                        variant="success"
                        disabled={actionLoading}
                        onClick={() => handlePmClosureDecision('APPROVE')}
                        className="bg-[#0b9c54] hover:bg-emerald-600 text-xs py-2.5 px-6"
                      >
                        <CheckCircle2 size={14} className="mr-1.5 inline" />
                        {actionLoading ? 'Processing...' : 'Approve Handover & Send for Final Lock'}
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="p-6 text-center bg-amber-50/50 border border-amber-200 rounded-xl text-xs text-amber-900 my-auto">
                    <strong>Awaiting Step 2 (Project Manager Approval):</strong> Closure request has been submitted and is currently in the Project Manager's review queue.
                  </div>
                )
              ) : (
                /* PM Cleared - Pending Final Closure */
                canFinalLock ? (
                  <div className="space-y-4">
                    <div className="border-b border-purple-200 pb-2">
                      <h3 className="text-xs font-black uppercase tracking-wider text-purple-900">
                        Step 3: Accounts / Director Final Financial Seal & Hard Lock
                      </h3>
                      <p className="text-[11px] text-slate-600 mt-0.5">
                        Clicking <strong>Finalize & Hard-Lock Project</strong> will automatically terminate all {selectedProject.active_leases_count || 0} active recurring lease(s), stop monthly rent alerts, and block all new requisitions or expense claims on {selectedProject.project_code}.
                      </p>
                    </div>
                    <Input
                      label="Final Financial Closure Remarks"
                      value={closureRemarks}
                      onChange={e => setClosureRemarks(e.target.value)}
                      placeholder="e.g. All vendor dues reconciled, deposits accounted, project locked..."
                    />
                    <div className="flex justify-end">
                      <Button
                        type="button"
                        variant="danger"
                        disabled={actionLoading}
                        onClick={handleFinalizeAndLockProject}
                        className="bg-rose-600 hover:bg-rose-700 text-xs py-2.5 px-6 shadow-sm"
                      >
                        <Lock size={14} className="mr-1.5 inline" />
                        {actionLoading ? 'Locking Project...' : `Finalize & Hard-Lock ${selectedProject.project_code}`}
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="p-6 text-center bg-purple-50/50 border border-purple-200 rounded-xl text-xs text-purple-900 my-auto">
                    <strong>Step 2 Cleared by PM!</strong> Awaiting final financial seal & hard lock from <strong>Accounts / Director</strong>.
                  </div>
                )
              )}
            </Card>
          </div>

          {/* DRILL-DOWN RECORD TABS FOR THIS PROJECT */}
          <Card className="overflow-hidden border-slate-200 bg-white">
            <div className="bg-slate-50 border-b border-slate-200 px-4 py-3 flex flex-wrap gap-2">
              <button
                onClick={() => setDetailTab('pos')}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-all ${
                  detailTab === 'pos' ? 'bg-[#2c2a57] text-white' : 'text-slate-600 hover:bg-slate-200/60'
                }`}
              >
                Purchase Orders & ARC Call-Offs ({selectedProject.purchase_orders?.length || 0})
              </button>
              <button
                onClick={() => setDetailTab('claims')}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-all ${
                  detailTab === 'claims' ? 'bg-[#2c2a57] text-white' : 'text-slate-600 hover:bg-slate-200/60'
                }`}
              >
                Site Expense Claims ({selectedProject.expense_claims?.length || 0})
              </button>
              <button
                onClick={() => setDetailTab('leases')}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-all ${
                  detailTab === 'leases' ? 'bg-[#2c2a57] text-white' : 'text-slate-600 hover:bg-slate-200/60'
                }`}
              >
                Recurring Leases & Deposits ({selectedProject.leases?.length || 0})
              </button>
            </div>

            <div className="p-4 overflow-x-auto custom-scrollbar">
              {detailTab === 'pos' && (
                (selectedProject.purchase_orders?.length || 0) === 0 ? (
                  <p className="text-center text-xs text-slate-400 py-8">No Purchase Orders recorded for this project.</p>
                ) : (
                  <table className="w-full text-left text-xs min-w-[800px]">
                    <thead>
                      <tr className="border-b border-slate-200 text-[10px] font-black uppercase text-slate-400">
                        <th className="py-2.5 px-2">PO / Call-Off</th>
                        <th className="py-2.5 px-2">Category</th>
                        <th className="py-2.5 px-2">Vendor</th>
                        <th className="py-2.5 px-2 text-right">Order Total</th>
                        <th className="py-2.5 px-2 text-right">Paid</th>
                        <th className="py-2.5 px-2 text-right">Pending</th>
                        <th className="py-2.5 px-2">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {selectedProject.purchase_orders.map((po, i) => (
                        <tr key={i} className="hover:bg-slate-50">
                          <td className="py-2.5 px-2 font-mono font-black text-[#2c2a57]">
                            {po.po_number}
                            <span className="block text-[10px] font-normal text-slate-400">{po.ticket_number}</span>
                          </td>
                          <td className="py-2.5 px-2 font-bold text-slate-600">{po.category}</td>
                          <td className="py-2.5 px-2 font-semibold text-slate-800">{po.vendor_name}</td>
                          <td className="py-2.5 px-2 text-right font-mono font-bold">₹{Number(po.grand_total || 0).toLocaleString('en-IN')}</td>
                          <td className="py-2.5 px-2 text-right font-mono font-bold text-emerald-700">₹{Number(po.disbursed_amount || 0).toLocaleString('en-IN')}</td>
                          <td className="py-2.5 px-2 text-right font-mono font-black text-rose-600">₹{Number(po.pending_amount || 0).toLocaleString('en-IN')}</td>
                          <td className="py-2.5 px-2"><StatusBadge status={po.status} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )
              )}

              {detailTab === 'claims' && (
                (selectedProject.expense_claims?.length || 0) === 0 ? (
                  <p className="text-center text-xs text-slate-400 py-8">No Employee or Vendor site expense claims recorded for this project.</p>
                ) : (
                  <table className="w-full text-left text-xs min-w-[800px]">
                    <thead>
                      <tr className="border-b border-slate-200 text-[10px] font-black uppercase text-slate-400">
                        <th className="py-2.5 px-2">Claim Ref</th>
                        <th className="py-2.5 px-2">Type</th>
                        <th className="py-2.5 px-2">Payee / Vendor</th>
                        <th className="py-2.5 px-2">Category</th>
                        <th className="py-2.5 px-2">Billing</th>
                        <th className="py-2.5 px-2 text-right">Amount</th>
                        <th className="py-2.5 px-2">Status</th>
                        <th className="py-2.5 px-2">Receipt</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {selectedProject.expense_claims.map((c, i) => (
                        <tr key={i} className="hover:bg-slate-50">
                          <td className="py-2.5 px-2 font-mono font-black text-[#2c2a57]">{c.claim_number}</td>
                          <td className="py-2.5 px-2 font-bold">{c.expense_type}</td>
                          <td className="py-2.5 px-2 font-semibold text-slate-800">{c.payee_name}</td>
                          <td className="py-2.5 px-2 text-slate-600">{c.expense_category}</td>
                          <td className="py-2.5 px-2">
                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded ${
                              c.is_billable_to_client ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'
                            }`}>
                              {c.is_billable_to_client ? 'Client Billable' : 'Company Cost'}
                            </span>
                          </td>
                          <td className="py-2.5 px-2 text-right font-mono font-black">₹{Number(c.total_amount || 0).toLocaleString('en-IN')}</td>
                          <td className="py-2.5 px-2"><StatusBadge status={c.status} /></td>
                          <td className="py-2.5 px-2">
                            {c.receipt_url && (
                              <button
                                type="button"
                                onClick={() => setPreviewDoc({ url: c.receipt_url, title: c.claim_number })}
                                className="text-indigo-600 hover:underline font-bold flex items-center gap-1"
                              >
                                <ExternalLink size={12} /> View
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )
              )}

              {detailTab === 'leases' && (
                (selectedProject.leases?.length || 0) === 0 ? (
                  <p className="text-center text-xs text-slate-400 py-8">No recurring Vehicle, Guest House, or Subscription contracts on this project.</p>
                ) : (
                  <table className="w-full text-left text-xs min-w-[750px]">
                    <thead>
                      <tr className="border-b border-slate-200 text-[10px] font-black uppercase text-slate-400">
                        <th className="py-2.5 px-2">PO / Ticket</th>
                        <th className="py-2.5 px-2">Lease Type</th>
                        <th className="py-2.5 px-2">Vendor</th>
                        <th className="py-2.5 px-2 text-right">Monthly Rate</th>
                        <th className="py-2.5 px-2 text-right">Security Deposit</th>
                        <th className="py-2.5 px-2">Billing Day</th>
                        <th className="py-2.5 px-2">Lease State</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {selectedProject.leases.map((ls, i) => (
                        <tr key={i} className="hover:bg-slate-50">
                          <td className="py-2.5 px-2 font-mono font-black text-[#2c2a57]">{ls.po_number || ls.ticket_number}</td>
                          <td className="py-2.5 px-2 font-bold text-indigo-700">{ls.category}</td>
                          <td className="py-2.5 px-2 font-semibold text-slate-800">{ls.vendor_name}</td>
                          <td className="py-2.5 px-2 text-right font-mono font-bold">₹{Number(ls.monthly_rate || 0).toLocaleString('en-IN')}/mo</td>
                          <td className="py-2.5 px-2 text-right font-mono font-bold text-purple-700">₹{Number(ls.security_deposit || 0).toLocaleString('en-IN')}</td>
                          <td className="py-2.5 px-2 font-mono">Day {ls.billing_trigger_date || 5}</td>
                          <td className="py-2.5 px-2"><StatusBadge status={ls.status} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )
              )}
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}