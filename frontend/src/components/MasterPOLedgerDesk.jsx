// src/components/MasterPOLedgerDesk.jsx
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import axios from 'axios';
import { 
  FileCheck, Search, ChevronDown, ChevronUp, Landmark, Layers3, 
  Calendar, ArrowLeft, Clock, Edit, Eye, X, Printer, Filter,
  UploadCloud, Paperclip, Trash2, FileText, CheckCircle2,
  ShieldAlert, AlertOctagon, Wallet, ExternalLink, Download, Scissors, RefreshCw, AlertTriangle,
  Receipt, DollarSign, Tag, CheckSquare, Building2, User, Layers, Send
} from 'lucide-react';
import { Card, Button, StatusBadge, Input } from './ui/SharedUI';

const API_BASE_URL = "https://aarvi-procure-system.onrender.com/api";

export default function MasterPOLedgerDesk({ currentUser }) {
  const storedSession = localStorage.getItem('aarvi_session') || sessionStorage.getItem('aarvi_session');
  const sessionUser = storedSession ? JSON.parse(storedSession) : {};
  const activeUser = currentUser || sessionUser;
  const currentUserId = activeUser?.id || null;
  const currentUserName = activeUser?.name || "System User";
  const currentUserRole = activeUser?.role || "";

  // 3-TAB ARCHITECTURE: 'ledger' | 'employee_claims' | 'renewals'
  const [activeMasterTab, setActiveMasterTab] = useState('ledger'); 
  
  const [ledgerList, setLedgerList] = useState([]);
  const [expiringContracts, setExpiringContracts] = useState([]); 
  const [employeeClaims, setEmployeeClaims] = useState([]);
  const [registeredProjects, setRegisteredProjects] = useState([]);
  const [loading, setLoading] = useState(false);
  const [claimsLoading, setClaimsLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  
  const [expandedRows, setExpandedRows] = useState({});
  const [selectedPoForView, setSelectedPoForView] = useState(null);
  const [poItems, setPoItems] = useState([]);
  
  // Modal Preview State
  const [previewDoc, setPreviewDoc] = useState(null);

  // Store dynamically fetched history logs for expanded rows
  const [rowLogs, setRowLogs] = useState({});

  // Filter Dropdown Selection States
  const [selectedProjectFilter, setSelectedProjectFilter] = useState('ALL');
  const [selectedTimeFilter, setSelectedTimeFilter] = useState('ALL'); 
  const [selectedPMFilter, setSelectedPMFilter] = useState('ALL'); 
  
  // Form states for PI, Tax Invoice, and Signed PO
  const [invoiceForms, setInvoiceForms] = useState({});
  const [taxInvoiceForms, setTaxInvoiceForms] = useState({});
  const [poFileForms, setPoFileForms] = useState({});
  
  const [editingInvoices, setEditingInvoices] = useState({});
  const [editingTaxInvoices, setEditingTaxInvoices] = useState({});
  const [editingPOs, setEditingPOs] = useState({});
  
  // Form states for Billing Date Editor
  const [editingBillingDate, setEditingBillingDate] = useState({});
  const [billingDateForms, setBillingDateForms] = useState({});

  // Milestone Balance Packet Request State (Purchase -> PM)
  const [sendingBalancePo, setSendingBalancePo] = useState(null);
  
  // Feature 4 Role Permissions:
  // - Signed PO stays strictly locked to Purchase Executive
  // - PI & Tax Invoice uploads are unlocked for Purchase Executive + Site Coordinator
  const isPurchaseExecutive = currentUserRole === 'Purchase Executive';
  const isSiteCoordinator = currentUserRole === 'Site Coordinator';
  const canUploadInvoices = isPurchaseExecutive || isSiteCoordinator;
  const isManagerOrDirector = ['Director', 'Project Manager', 'Admin', 'IT Manager'].includes(currentUserRole);
  
  const canViewAll = [
    'Director', 
    'Purchase Executive', 
    'Admin', 
    'Accounts', 
    'Accounts Executive', 
    'Finance Manager',
    'Invoice Team',
    'IT Manager'
  ].includes(currentUserRole);

  const fetchProjectsDirectory = useCallback(async () => {
    try {
      const res = await axios.get(`${API_BASE_URL}/projects`);
      if (Array.isArray(res.data)) setRegisteredProjects(res.data);
    } catch (err) {
      console.error("Failed to fetch project directory", err);
    }
  }, []);

  const fetchLedgerPOs = useCallback(async () => {
    setLoading(true);
    try {
      const res = await axios.get(`${API_BASE_URL}/purchase-orders/finalized`, {
        params: {
          user_id: currentUserId || undefined,
          user_role: currentUserRole || undefined
        }
      });
      const list = Array.isArray(res.data) ? res.data : [];
      setLedgerList(list);
      
      const initialForms = {};
      const initialTaxForms = {};
      const initialPoFileForms = {};
      
      list.forEach(po => {
        initialForms[po.po_number] = {
          invoice_no: po.invoice_no || '',
          invoice_date: po.invoice_date || '',
          payment_terms: po.invoice_duration || po.payment_terms || '', 
          file: null
        };
        
        initialTaxForms[po.po_number] = {
          tax_invoice_no: po.tax_invoice_no || '',
          tax_invoice_date: po.tax_invoice_date || '',
          file: null
        };

        initialPoFileForms[po.po_number] = {
          file: null
        };
      });
      
      setInvoiceForms(initialForms);
      setTaxInvoiceForms(initialTaxForms);
      setPoFileForms(initialPoFileForms);
    } catch (err) {
      console.error("Error fetching Master PO Ledger", err);
    } finally {
      setLoading(false);
    }
  }, [currentUserId, currentUserRole]);

  const fetchExpiringContracts = useCallback(async () => {
    try {
      const res = await axios.get(`${API_BASE_URL}/purchase-orders/expiring`);
      setExpiringContracts(Array.isArray(res.data) ? res.data : []);
    } catch (err) {
      console.error("Error fetching expiring contracts", err);
    }
  }, []);

  const fetchEmployeeClaims = useCallback(async () => {
    setClaimsLoading(true);
    try {
      const res = await axios.get(`${API_BASE_URL}/expenses/all`, {
        params: {
          user_id: currentUserId || undefined,
          user_role: currentUserRole || undefined
        }
      });
      setEmployeeClaims(Array.isArray(res.data) ? res.data : []);
    } catch (err) {
      console.error("Error fetching site expense claims ledger", err);
    } finally {
      setClaimsLoading(false);
    }
  }, [currentUserId, currentUserRole]);

  useEffect(() => {
    let isMounted = true;
    const timer = setTimeout(() => {
      if (isMounted) {
        fetchProjectsDirectory();
        if (activeMasterTab === 'ledger') fetchLedgerPOs();
        if (activeMasterTab === 'renewals') fetchExpiringContracts();
        if (activeMasterTab === 'employee_claims') fetchEmployeeClaims();
      }
    }, 0);
    return () => { isMounted = false; clearTimeout(timer); };
  }, [activeMasterTab, fetchLedgerPOs, fetchExpiringContracts, fetchEmployeeClaims, fetchProjectsDirectory]);

  // Load POs & claims on mount in parallel so unified KPI cards stay accurate across tabs
  useEffect(() => {
    fetchLedgerPOs();
    fetchEmployeeClaims();
  }, [fetchLedgerPOs, fetchEmployeeClaims]);

  const resolveProjectName = useCallback((code, existingName) => {
    if (existingName && existingName.trim() && existingName !== code) return existingName;
    const fromLedger = ledgerList.find(p => p.project_code === code && p.project_name);
    if (fromLedger) return fromLedger.project_name;
    const fromReg = registeredProjects.find(p => p.project_code === code);
    return fromReg ? fromReg.project_name : '';
  }, [ledgerList, registeredProjects]);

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

  const handlePreviewFile = (url, title) => {
    if (!url) return;
    let fullUrl = url.startsWith('/') ? `https://aarvi-procure-system.onrender.com${url}` : url;
    setPreviewDoc({ url: fullUrl, title });
  };

  // Mathematical Offset Engine & Billing Logic for Display
  const getLeaseMetrics = (po) => {
    if (!po.is_recurring || !po.contract_end_date) return null;
    const end = new Date(po.contract_end_date);
    const today = new Date();
    
    const monthsLeft = Math.max(0, (end.getFullYear() - today.getFullYear()) * 12 + (end.getMonth() - today.getMonth()));
    
    const deposit = parseFloat(po.security_deposit_amount) || 0;
    const rate = parseFloat(po.monthly_rate) || 0;
    
    return { monthsLeft, deposit, rate };
  };

  const handleTruncatePO = async (poNumber) => {
    const actualMonthsUsed = prompt("Early Contract Closure.\nHow many total months were actually consumed? (e.g. 4)");
    if (!actualMonthsUsed || isNaN(actualMonthsUsed)) return;

    const depositAdjusted = prompt("Security Deposit Recovery.\nEnter amount of deposit being offset/adjusted from final payout: (e.g. 100000)");
    if (!depositAdjusted || isNaN(depositAdjusted)) return;

    const remarks = prompt("Provide reasoning for early termination (Required):");
    if (!remarks) return;

    if (!window.confirm(`WARNING: You are about to permanently truncate PO ${poNumber} to ${actualMonthsUsed} months and adjust ₹${depositAdjusted} from the final payout. This will close the contract. Proceed?`)) return;

    try {
      await axios.put(`${API_BASE_URL}/purchase-orders/${poNumber}/truncate`, {
        user_name: currentUserName,
        remarks: remarks,
        actual_months_used: parseInt(actualMonthsUsed, 10),
        deposit_adjusted_amount: parseFloat(depositAdjusted)
      });
      alert(`Success! Contract PO ${poNumber} truncated and unspent funds returned to project ledger.`);
      fetchLedgerPOs();
    } catch (err) {
      alert("Failed to truncate contract: " + (err.response?.data?.detail || "System Error"));
    }
  };

  // SEND PENDING MILESTONE BALANCE FOR PM APPROVAL DIRECTLY FROM LEDGER
  const handleQuickSendBalanceToPM = async (po) => {
    const note = prompt(
      `Forward pending balance (₹${Math.max(0, (po.grand_total || 0) - (po.disbursed_amount || 0)).toLocaleString('en-IN')}) for ${po.po_number} to Project Manager with full payment history? Add optional remark:`,
      `Pending balance payout under terms (${po.payment_terms}) routed for PM clearance.`
    );
    if (note === null) return;

    setSendingBalancePo(po.po_number);
    try {
      const formData = new FormData();
      formData.append('user_name', currentUserName);
      formData.append('invoice_no', po.tax_invoice_no || po.invoice_no || '');
      formData.append('remarks', note);

      await axios.post(`${API_BASE_URL}/purchase-orders/${po.po_number}/request-balance-pm-approval`, formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });
      alert(`Pending balance packet for ${po.po_number} sent to Project Manager for approval!`);
      fetchLedgerPOs();
    } catch (err) {
      alert(err.response?.data?.detail || "Failed to dispatch balance approval request to PM.");
    } finally {
      setSendingBalancePo(null);
    }
  };

  // RENEWAL SUBMISSION
  const [renewalForm, setRenewalForm] = useState({});
  const handleRenewSubmit = async (poNumber) => {
    const formState = renewalForm[poNumber];
    if (!formState || !formState.months || !formState.endDate || !formState.remarks) {
      alert("Please fill all renewal fields.");
      return;
    }

    try {
      await axios.put(`${API_BASE_URL}/purchase-orders/${poNumber}/renew`, {
        user_name: currentUserName,
        user_role: currentUserRole || "Manager",
        additional_months: parseInt(formState.months, 10),
        new_end_date: formState.endDate,
        remarks: formState.remarks
      });
      alert(`Success! PO ${poNumber} has been successfully renewed and ceiling increased.`);
      
      setRenewalForm(prev => {
        const newState = { ...prev };
        delete newState[poNumber];
        return newState;
      });
      fetchExpiringContracts();
    } catch (err) {
      alert("Failed to process renewal.");
    }
  };

  // UPDATE BILLING DATE SUBMISSION
  const handleBillingDateSubmit = async (poNumber) => {
    try {
      const newDate = parseInt(billingDateForms[poNumber], 10);
      if (!newDate || newDate < 1 || newDate > 28) {
        alert("Valid billing date (1-28) required.");
        return;
      }
      await axios.put(`${API_BASE_URL}/purchase-orders/${poNumber}/billing-date`, {
        user_name: currentUserName,
        billing_trigger_date: newDate
      });
      alert("Billing cycle successfully updated.");
      setEditingBillingDate(prev => ({...prev, [poNumber]: false}));
      fetchLedgerPOs();
    } catch (err) {
      alert("Failed to update billing date.");
    }
  };

  // --- Form Handlers ---
  const handlePoFileChange = (poNumber, event) => {
    const file = event.target.files[0];
    setPoFileForms(prev => ({ ...prev, [poNumber]: { file } }));
  };

  const toggleEditPO = (poNumber) => {
    setEditingPOs(prev => ({ ...prev, [poNumber]: !prev[poNumber] }));
    if (editingInvoices[poNumber]) setEditingInvoices(prev => ({...prev, [poNumber]: false}));
    if (editingTaxInvoices[poNumber]) setEditingTaxInvoices(prev => ({...prev, [poNumber]: false}));
  };

  const handleSaveSignedPo = async (poNumber) => {
    if (!isPurchaseExecutive) {
      alert("Only Purchase Executives are permitted to upload Signed PO documents.");
      return;
    }
    const formState = poFileForms[poNumber];
    if (!formState?.file) {
      alert("Please select a signed PO file first.");
      return;
    }
    const formData = new FormData();
    formData.append('file', formState.file);
    try {
      await axios.put(`${API_BASE_URL}/purchase-orders/${poNumber}/signed-po`, formData, { 
        headers: { 'Content-Type': 'multipart/form-data'} 
      });
      setEditingPOs(prev => ({ ...prev, [poNumber]: false }));
      fetchLedgerPOs(); 
    } catch (err) { 
      alert("Failed to upload signed PO file."); 
    }
  };

  const handleInputChange = (poNumber, field, value) => {
    setInvoiceForms(prev => ({ ...prev, [poNumber]: { ...prev[poNumber], [field]: value } }));
  };

  const handleFileChange = (poNumber, event) => {
    const file = event.target.files[0];
    setInvoiceForms(prev => ({ ...prev, [poNumber]: { ...prev[poNumber], file: file } }));
  };

  const toggleEditInvoice = (poNumber) => {
    setEditingInvoices(prev => ({ ...prev, [poNumber]: !prev[poNumber] }));
    if (editingTaxInvoices[poNumber]) setEditingTaxInvoices(prev => ({...prev, [poNumber]: false}));
    if (editingPOs[poNumber]) setEditingPOs(prev => ({...prev, [poNumber]: false}));
  };

  const handleTaxInputChange = (poNumber, field, value) => {
    setTaxInvoiceForms(prev => ({ ...prev, [poNumber]: { ...prev[poNumber], [field]: value } }));
  };

  const handleTaxFileChange = (poNumber, event) => {
    const file = event.target.files[0];
    setTaxInvoiceForms(prev => ({ ...prev, [poNumber]: { ...prev[poNumber], file: file } }));
  };

  const toggleEditTaxInvoice = (poNumber) => {
    setEditingTaxInvoices(prev => ({ ...prev, [poNumber]: !prev[poNumber] }));
    if (editingInvoices[poNumber]) setEditingInvoices(prev => ({...prev, [poNumber]: false}));
    if (editingPOs[poNumber]) setEditingPOs(prev => ({...prev, [poNumber]: false}));
  };

  const handleSaveInvoiceDetails = async (poNumber) => {
    const formState = invoiceForms[poNumber] || {};
    const formData = new FormData();
    formData.append('invoice_no', formState.invoice_no || '');
    formData.append('invoice_date', formState.invoice_date || '');
    formData.append('invoice_duration', formState.payment_terms || ''); 
    formData.append('invoice_remark', ""); 
    
    if (formState.file) formData.append('file', formState.file);
    try {
      await axios.put(`${API_BASE_URL}/purchase-orders/${poNumber}/invoice`, formData, {
        headers: { 'Content-Type': 'multipart/form-data'}
      });
      setEditingInvoices(prev => ({ ...prev, [poNumber]: false }));
      fetchLedgerPOs(); 
    } catch (err) {
      alert(err.response?.data?.detail || "Failed to save Proforma Invoice details.");
    }
  };

  const handleSaveTaxInvoiceDetails = async (poNumber) => {
    const formState = taxInvoiceForms[poNumber] || {};
    const formData = new FormData();
    formData.append('tax_invoice_no', formState.tax_invoice_no || '');
    formData.append('tax_invoice_date', formState.tax_invoice_date || '');
    
    if (formState.file) formData.append('file', formState.file);
    try {
      await axios.put(`${API_BASE_URL}/purchase-orders/${poNumber}/tax-invoice`, formData, {
        headers: { 'Content-Type': 'multipart/form-data'}
      });
      setEditingTaxInvoices(prev => ({ ...prev, [poNumber]: false }));
      fetchLedgerPOs(); 
    } catch (err) {
      alert(err.response?.data?.detail || "Failed to save Final Tax Invoice.");
    }
  };

  const handleDeleteInvoiceFile = async (poNumber) => {
    if (!isPurchaseExecutive) return;
    if (!window.confirm("Are you sure you want to permanently delete this attached Proforma Invoice?")) return;
    try {
      await axios.delete(`${API_BASE_URL}/purchase-orders/${poNumber}/invoice-file`);
      fetchLedgerPOs();
    } catch (err) { alert("Failed to delete attachment."); }
  };

  const openPoDocumentSection = async (po) => {
    setSelectedPoForView(po);
    try {
      const res = await axios.get(`${API_BASE_URL}/requisitions/${po.ticket_number}/quotations`);
      setPoItems(res.data.filter(q => q.is_selected === true));
    } catch (err) { console.error("Error generating PO template", err); }
  };

  const isWithinLast6Months = (dateStr) => {
    if (!dateStr || dateStr === 'N/A') return false;
    try {
      const cleanStr = dateStr.split(' ')[0];
      const parts = cleanStr.split('-');
      const day = parseInt(parts[0], 10);
      
      const monthsMap = { jan:0, feb:1, mar:2, apr:3, may:4, jun:5, jul:6, aug:7, sep:8, oct:9, nov:10, dec:11 };
      const month = monthsMap[parts[1].toLowerCase()];
      const year = parseInt(parts[2], 10);
      
      const poDate = new Date(year, month, day);
      const comparisonLimit = new Date(); 
      comparisonLimit.setMonth(comparisonLimit.getMonth() - 6);
      return poDate >= comparisonLimit;
    } catch(e) { return true; }
  };

  // FILTERED POs (Supports Site Coordinator scoping)
  const filteredLedger = useMemo(() => {
    return ledgerList.filter(po => {
      // 1. Role Based Filtering
      if (!canViewAll) {
        if (isSiteCoordinator) {
          // Backend already scopes by coordinator_id; apply client guard only if field is present
          if (po.coordinator_id && Number(po.coordinator_id) !== Number(currentUserId)) return false;
        } else {
          if (po.pm_id !== currentUserId && po.project_manager !== currentUserName) return false;
        }
      } else {
        if (selectedPMFilter !== 'ALL' && po.project_manager !== selectedPMFilter) return false;
      }

      // 2. Dropdown Filters
      if (selectedProjectFilter !== 'ALL' && po.project_code !== selectedProjectFilter) return false;
      if (selectedTimeFilter === '6_MONTHS' && !isWithinLast6Months(po.generated_at)) return false;
      
      // 3. Search Bar
      if (searchQuery) {
        const search = searchQuery.toLowerCase();
        const matchesSearch =
          (po.po_number || '').toLowerCase().includes(search) ||
          (po.ticket_number || '').toLowerCase().includes(search) ||
          (po.project_code || '').toLowerCase().includes(search) ||
          (po.project_name || '').toLowerCase().includes(search) ||
          (po.vendor_name || '').toLowerCase().includes(search) ||
          (po.arc_number || '').toLowerCase().includes(search);
        if (!matchesSearch) return false;
      }
      
      return true;
    });
  }, [ledgerList, selectedProjectFilter, selectedTimeFilter, selectedPMFilter, searchQuery, currentUserId, currentUserName, canViewAll, isSiteCoordinator]);

  // FILTERED SITE CLAIMS (EMPLOYEE & VENDOR)
  const filteredClaims = useMemo(() => {
    return employeeClaims.filter(c => {
      if (!canViewAll) {
        if (isSiteCoordinator) {
          if (c.submitted_by_id && Number(c.submitted_by_id) !== Number(currentUserId)) return false;
        } else {
          if (c.assigned_pm_id && Number(c.assigned_pm_id) !== Number(currentUserId)) return false;
        }
      } else {
        if (selectedPMFilter !== 'ALL' && (c.project_manager_name || '') !== selectedPMFilter) return false;
      }

      if (selectedProjectFilter !== 'ALL' && c.project_code !== selectedProjectFilter) return false;
      if (selectedTimeFilter === '6_MONTHS' && !isWithinLast6Months(c.created_at)) return false;

      if (searchQuery) {
        const search = searchQuery.toLowerCase();
        const pName = resolveProjectName(c.project_code, c.project_name);
        const matches = 
          (c.claim_number || '').toLowerCase().includes(search) ||
          (c.project_code || '').toLowerCase().includes(search) ||
          pName.toLowerCase().includes(search) ||
          (c.emp_name || '').toLowerCase().includes(search) ||
          (c.emp_code || '').toLowerCase().includes(search) ||
          (c.vendor_name || '').toLowerCase().includes(search) ||
          (c.vendor_invoice_no || '').toLowerCase().includes(search) ||
          (c.expense_category || '').toLowerCase().includes(search) ||
          (c.client_invoice_no && c.client_invoice_no.toLowerCase().includes(search));
        if (!matches) return false;
      }
      return true;
    });
  }, [employeeClaims, selectedProjectFilter, selectedTimeFilter, selectedPMFilter, searchQuery, canViewAll, isSiteCoordinator, currentUserId, resolveProjectName]);

  // UNIFIED METRICS: Combining Vendor POs + Non-Rejected Site Claims
  const analyticsMetrics = useMemo(() => {
    let poSpend = 0;
    let reimbursablePO = 0;
    let nonReimbursablePO = 0;
    const projectCodes = new Set();
    
    filteredLedger.forEach(po => {
      poSpend += (po.grand_total || 0);
      if (po.project_code) projectCodes.add(po.project_code);
      
      const itemArray = po.items || [];
      if (itemArray.length === 0) {
        nonReimbursablePO += (po.grand_total || 0); 
      } else {
        const reimbursableCount = itemArray.filter(i => i.is_reimbursable).length;
        const ratio = reimbursableCount / itemArray.length;
        reimbursablePO += (po.grand_total || 0) * ratio;
        nonReimbursablePO += (po.grand_total || 0) * (1 - ratio);
      }
    });

    let claimsSpend = 0;
    let claimsBillable = 0;
    let claimsCompany = 0;

    filteredClaims.forEach(c => {
      if (c.status === 'Rejected by PM') return;
      const amt = parseFloat(c.total_amount) || 0;
      claimsSpend += amt;
      if (c.project_code) projectCodes.add(c.project_code);
      if (c.is_billable_to_client) {
        claimsBillable += amt;
      } else {
        claimsCompany += amt;
      }
    });

    const totalOutflow = poSpend + claimsSpend;
    const totalReimbursable = reimbursablePO + claimsBillable;
    const totalCompanyCost = nonReimbursablePO + claimsCompany;

    const reimbursablePercentage = totalOutflow > 0 ? (totalReimbursable / totalOutflow) * 100 : 0;
    const nonReimbursablePercentage = totalOutflow > 0 ? (totalCompanyCost / totalOutflow) * 100 : 0;

    return { 
      poSpend, 
      claimsSpend, 
      totalOutflow, 
      totalReimbursable, 
      totalCompanyCost, 
      reimbursablePercentage, 
      nonReimbursablePercentage, 
      uniqueSitesCount: projectCodes.size 
    };
  }, [filteredLedger, filteredClaims]);

  // Unified Project Filter Options combining POs, Claims, and Project Registry with Names
  const uniqueProjectFilterOptions = useMemo(() => {
    const map = new Map();
    ledgerList.forEach(po => {
      if (po.project_code) map.set(po.project_code, po.project_name || '');
    });
    employeeClaims.forEach(c => {
      if (c.project_code && !map.has(c.project_code)) {
        map.set(c.project_code, resolveProjectName(c.project_code, c.project_name));
      }
    });
    return Array.from(map.entries()).map(([code, name]) => ({ code, name }));
  }, [ledgerList, employeeClaims, resolveProjectName]);

  const uniquePMOptions = useMemo(() => {
    const set = new Set();
    ledgerList.forEach(po => {
      if (po.project_manager && po.project_manager !== "Pending / N/A") set.add(po.project_manager);
    });
    employeeClaims.forEach(c => {
      if (c.project_manager_name && c.project_manager_name.trim()) set.add(c.project_manager_name.trim());
    });
    return ['ALL', ...Array.from(set).sort()];
  }, [ledgerList, employeeClaims]);

  // CORPORATE REIMBURSEMENT & PO CSV EXPORT
  const handleExportToExcel = () => {
    if (activeMasterTab === 'employee_claims') {
      if (!filteredClaims || filteredClaims.length === 0) {
        alert("No site expense claims to export based on current filters.");
        return;
      }

      const headers = [
        "Sr No",
        "Claim Number",
        "Expense Type",
        "Date Raised",
        "Project Code",
        "Project Name",
        "Project Manager",
        "Employee / Vendor Code",
        "Employee / Vendor Name",
        "Vendor Bill / Inv No",
        "Expense Category",
        "Amount Claimed (INR)",
        "Billable to Client",
        "Workflow Status",
        "NEFT / Bank UTR",
        "Disbursed Date",
        "Client Invoice No",
        "Client Invoice Date",
        "Recovery Status",
        "Recovered Date"
      ];

      const csvRows = filteredClaims.map((c, idx) => {
        const isVendor = c.expense_type === 'Vendor' || String(c.emp_code || '').startsWith('VND-');
        const pName = resolveProjectName(c.project_code, c.project_name);
        return [
          idx + 1,
          `"${c.claim_number || ''}"`,
          `"${isVendor ? 'Vendor Expense' : 'Employee Expense'}"`,
          `"${c.created_at || ''}"`,
          `"${c.project_code || ''}"`,
          `"${(pName || '').replace(/"/g, '""')}"`,
          `"${(c.project_manager_name || 'N/A').replace(/"/g, '""')}"`,
          `"${c.emp_code || ''}"`,
          `"${(isVendor ? (c.vendor_name || c.emp_name) : c.emp_name || '').replace(/"/g, '""')}"`,
          `"${c.vendor_invoice_no || ''}"`,
          `"${c.expense_category || ''}"`,
          `"${c.total_amount || 0}"`,
          `"${c.is_billable_to_client ? 'YES (Client Reimbursable)' : 'NO (Company Cost)'}"`,
          `"${c.status || ''}"`,
          `"${c.neft_utr || 'Pending'}"`,
          `"${c.paid_date || 'Unpaid'}"`,
          `"${c.client_invoice_no || 'Pending'}"`,
          `"${c.invoiced_date || ''}"`,
          `"${!c.is_billable_to_client ? 'Internal Cost' : c.is_recovered ? 'Recovered' : 'Pending Recovery'}"`,
          `"${c.recovered_date || ''}"`
        ].join(',');
      });
      
      const csvString = [headers.join(','), ...csvRows].join('\n');
      const blob = new Blob([csvString], { type: 'text/csv;charset=utf-8;' });
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.setAttribute('href', url);
      a.setAttribute('download', `Aarvi_Site_Reimbursement_Ledger_${selectedProjectFilter}_${new Date().toISOString().slice(0,10)}.csv`);
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      return;
    }

    // Default: Export Vendor PO Ledger
    if (!filteredLedger || filteredLedger.length === 0) {
      alert("No records to export based on current filters.");
      return;
    }

    const headers = [
      "PO Number", "ARC Reference", "PO Date", "Project Manager", "Project Code", "Project Name", "Vendor Name", 
      "Product Descriptions", "Quantities", "Duration of Contract", "Payment Terms", "Balance Due Date",
      "Base Amount", "GST Amount", "Total Amount", 
      "PI Uploaded By", "Tax Invoice No", "Tax Invoice Date", "Tax Invoice Uploaded By",
      "Disbursed Payment", "Remaining Balance", "Payment UTR", "Payment Date", "Current Status"
    ];

    const csvRows = filteredLedger.map(po => {
      const products = po.items ? po.items.map(i => i.desc).join(" | ").replace(/"/g, '""') : "N/A";
      const quantities = po.items ? po.items.map(i => i.qty).join(" | ") : "0";
      const balance = Math.max(0, (po.grand_total || 0) - (po.disbursed_amount || 0));
      const piBy = po.pi_uploaded_by ? `${po.pi_uploaded_by} (${po.pi_uploaded_role || ''})` : '';
      const taxBy = po.tax_invoice_uploaded_by ? `${po.tax_invoice_uploaded_by} (${po.tax_invoice_uploaded_role || ''})` : '';
      return [
        `"${po.po_number}"`, `"${po.arc_number || 'Standard PO'}"`, `"${po.generated_at}"`, `"${po.project_manager}"`, `"${po.project_code}"`, `"${(po.project_name || '').replace(/"/g, '""')}"`, `"${(po.vendor_name || '').replace(/"/g, '""')}"`,
        `"${products}"`, `"${quantities}"`, `"${po.contract_duration}"`, `"${(po.payment_terms || '').replace(/"/g, '""')}"`, `"${po.balance_due_date || ''}"`,
        `"${po.base_total}"`, `"${po.gst_amount}"`, `"${po.grand_total}"`,
        `"${piBy}"`, `"${po.tax_invoice_no}"`, `"${po.tax_invoice_date}"`, `"${taxBy}"`,
        `"${po.disbursed_amount}"`, `"${balance}"`, `"${po.utr_no}"`, `"${po.payment_date}"`, `"${po.status}"`
      ].join(',');
    });

    const csvString = [headers.join(','), ...csvRows].join('\n');
    const blob = new Blob([csvString], { type: 'text/csv;charset=utf-8;' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.setAttribute('href', url);
    a.setAttribute('download', `Aarvi_Master_PO_Ledger_${new Date().toISOString().slice(0,10)}.csv`);
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  return (
    <div className="space-y-6 relative sm:px-2 md:px-4 lg:px-0 pb-12">
      
      {/* IN-APP MODAL DOCUMENT VIEWER */}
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
                <iframe src={previewDoc.url} className="w-full h-full border-0" title="Document Preview" />
              )}
            </div>
          </div>
        </div>
      )}

      {/* HEADER SECTION WITH 3-TAB NAVIGATION */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center border-b border-slate-200 pb-5 gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-[#2c2a57] tracking-tight">Master PO & Spend Ledger</h1>
          <p className="text-sm text-slate-500 font-medium mt-1">
            {isSiteCoordinator
              ? "View Purchase Orders for your raised requests and upload Proforma or Final Tax Invoices."
              : "Audit vendor POs & ARC drawdowns, track employee/vendor site claims, and manage contract renewals."}
          </p>
        </div>
        
        <div className="flex flex-wrap gap-2 bg-slate-100 p-1.5 rounded-xl border border-slate-200 w-full md:w-auto">
          <Button 
            variant={activeMasterTab === 'ledger' ? 'primary' : 'ghost'} 
            onClick={() => setActiveMasterTab('ledger')} 
            className="text-[11px] md:text-xs py-2 px-3 flex-1 md:flex-none whitespace-nowrap"
          >
            <Wallet size={14} className="mr-1.5 inline" /> <span>Vendor POs ({filteredLedger.length})</span>
          </Button>

          {/* Site Expense Claims Ledger (Employee & Vendor) */}
          <Button 
            variant={activeMasterTab === 'employee_claims' ? 'primary' : 'ghost'} 
            onClick={() => setActiveMasterTab('employee_claims')} 
            className="text-[11px] md:text-xs py-2 px-3 flex-1 md:flex-none whitespace-nowrap"
          >
            <Receipt size={14} className="mr-1.5 inline" /> 
            <span>Site Claims ({filteredClaims.length})</span>
          </Button>

          {!isSiteCoordinator && (
            <Button 
              variant={activeMasterTab === 'renewals' ? 'primary' : 'ghost'} 
              onClick={() => setActiveMasterTab('renewals')} 
              className="text-[11px] md:text-xs py-2 px-3 flex-1 md:flex-none whitespace-nowrap"
            >
              <RefreshCw size={14} className="mr-1.5 inline" /> 
              <span>Leases & Renewals {expiringContracts.length > 0 && <span className="ml-1 bg-rose-500 text-white px-1.5 py-0.5 rounded-full text-[9px]">{expiringContracts.length}</span>}</span>
            </Button>
          )}
        </div>
      </div>

      {/* UNIFIED PROJECT BURN ANALYTICS CARDS */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        <Card className="p-4 flex items-center justify-between border-l-4 border-emerald-500 bg-white shadow-2xs">
          <div>
            <p className="text-xs font-bold text-slate-400 uppercase tracking-wider">Total Project Outflow</p>
            <h3 className="text-xl font-black text-slate-900 mt-0.5">₹{analyticsMetrics.totalOutflow.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</h3>
            <div className="flex gap-3 text-[10px] font-bold text-slate-500 mt-1">
              <span>Vendor POs: ₹{analyticsMetrics.poSpend.toLocaleString('en-IN', { maximumFractionDigits: 0 })}</span>
              <span>•</span>
              <span className="text-indigo-600">Site Claims: ₹{analyticsMetrics.claimsSpend.toLocaleString('en-IN', { maximumFractionDigits: 0 })}</span>
            </div>
          </div>
          <div className="p-3 rounded-xl bg-emerald-50 text-emerald-600 shrink-0"><Landmark size={20} /></div>
        </Card>

        <Card className="p-4 flex items-center justify-between bg-white shadow-2xs border border-slate-200">
          <div className="space-y-1.5 flex-1 pr-2">
            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">Reimbursable Split</p>
            <div className="space-y-1">
              <div className="text-xs font-bold text-slate-700 flex justify-between">
                <span className="text-cyan-600">Client Billable:</span>
                <span>₹{analyticsMetrics.totalReimbursable.toLocaleString('en-IN', { maximumFractionDigits: 0 })} ({analyticsMetrics.reimbursablePercentage.toFixed(1)}%)</span>
              </div>
              <div className="text-xs font-bold text-slate-700 flex justify-between">
                <span className="text-amber-600">Company Cost:</span>
                <span>₹{analyticsMetrics.totalCompanyCost.toLocaleString('en-IN', { maximumFractionDigits: 0 })} ({analyticsMetrics.nonReimbursablePercentage.toFixed(1)}%)</span>
              </div>
            </div>
          </div>
          <div className="relative w-12 h-12 rounded-full flex items-center justify-center flex-shrink-0"
               style={{ background: `conic-gradient(#06b6d4 0% ${analyticsMetrics.reimbursablePercentage}%, #f59e0b ${analyticsMetrics.reimbursablePercentage}% 100%)` }}>
            <div className="w-8 h-8 bg-white rounded-full absolute"></div>
          </div>
        </Card>

        <Card className="p-4 grid grid-cols-2 gap-2 bg-white shadow-2xs border border-slate-200">
          <div>
            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1"><FileCheck size={12} /> Active Scope</p>
            <h4 className="text-base font-black text-slate-800 mt-1">{filteredLedger.length} POs / {filteredClaims.length} Claims</h4>
          </div>
          <div>
            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1"><Layers3 size={12} /> Sites Served</p>
            <h4 className="text-base font-black text-slate-800 mt-1">{analyticsMetrics.uniqueSitesCount} Projects</h4>
          </div>
        </Card>
      </div>

      {/* SHARED SEARCH & PROJECT / PM FILTER BAR */}
      <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3 bg-slate-50 p-3 rounded-xl border border-slate-200">
        <div className="flex-1 relative">
          <Search className="absolute left-3 top-2.5 text-slate-400" size={15} />
          <input 
            type="text" 
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={activeMasterTab === 'employee_claims' ? "Search Claim No, Employee, Vendor, Project, or Category..." : "Search PO number, ARC ref, vendor, or project..."} 
            className="w-full bg-white border border-slate-200 rounded-lg pl-9 pr-4 py-1.5 text-xs text-slate-800 outline-none focus:border-[#2c2a57] shadow-3xs"
          />
        </div>
        
        <div className="flex flex-wrap items-center gap-2">
          
          {canViewAll && activeMasterTab !== 'renewals' && (
            <div className="flex items-center space-x-1.5 bg-white border border-slate-200 rounded-lg px-2 py-1 shadow-3xs">
              <Filter size={12} className="text-slate-400" />
              <span className="text-[11px] font-bold text-slate-500 uppercase hidden sm:inline">Manager:</span>
              <select value={selectedPMFilter} onChange={(e) => setSelectedPMFilter(e.target.value)} className="bg-transparent text-xs font-bold text-slate-700 outline-none cursor-pointer max-w-[140px] truncate">
                {uniquePMOptions.map(pm => <option key={pm} value={pm}>{pm === 'ALL' ? 'All PMs' : pm}</option>)}
              </select>
            </div>
          )}

          {/* Unified Project Code + Name Selector */}
          <div className="flex items-center space-x-1.5 bg-white border border-slate-200 rounded-lg px-2 py-1 shadow-3xs">
            <Filter size={12} className="text-slate-400" />
            <span className="text-[11px] font-bold text-slate-500 uppercase hidden sm:inline">Project:</span>
            <select value={selectedProjectFilter} onChange={(e) => setSelectedProjectFilter(e.target.value)} className="bg-transparent text-xs font-bold text-slate-700 outline-none cursor-pointer max-w-[180px] truncate">
              <option value="ALL">All Projects</option>
              {uniqueProjectFilterOptions.map(p => (
                <option key={p.code} value={p.code}>
                  {p.code}{p.name ? ` — ${p.name}` : ''}
                </option>
              ))}
            </select>
          </div>
          
          <div className="flex items-center space-x-1.5 bg-white border border-slate-200 rounded-lg px-2 py-1 shadow-3xs">
            <Calendar size={12} className="text-slate-400" />
            <span className="text-[11px] font-bold text-slate-500 uppercase hidden sm:inline">Duration:</span>
            <select value={selectedTimeFilter} onChange={(e) => setSelectedTimeFilter(e.target.value)} className="bg-transparent text-xs font-bold text-slate-700 outline-none cursor-pointer">
              <option value="ALL">All-Time</option>
              <option value="6_MONTHS">Last 6 Months</option>
            </select>
          </div>

          <button 
            onClick={handleExportToExcel}
            className="bg-[#0b9c54] hover:bg-emerald-600 text-white rounded-lg transition-all flex items-center justify-center space-x-1.5 px-3 py-1.5 text-[11px] font-bold shadow-3xs w-full sm:w-auto cursor-pointer"
          >
            <Download size={13} /> 
            <span>{activeMasterTab === 'employee_claims' ? 'Export Claims CSV' : 'Export POs CSV'}</span>
          </button>
        </div>
      </div>

      {/* TAB 2: SITE EXPENSE CLAIMS LEDGER (EMPLOYEE & VENDOR) */}
      {activeMasterTab === 'employee_claims' && (
        <div className="space-y-4 animate-in fade-in duration-300">
          <Card className="overflow-hidden border-slate-200 shadow-sm bg-white">
            <div className="p-4 bg-slate-50 border-b border-slate-200 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2">
              <div>
                <h3 className="font-black text-[#2c2a57] text-sm flex items-center gap-2">
                  <Receipt size={16} className="text-indigo-600" /> Site Employee & Vendor Expense Audit Trail
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">Comprehensive ledger of PM approvals, Accounts payouts, and client reimbursement recovery.</p>
              </div>
              <span className="text-xs font-bold text-slate-600 bg-white border border-slate-200 px-3 py-1 rounded-lg">
                Total Claims: {filteredClaims.length}
              </span>
            </div>

            <div className="overflow-x-auto custom-scrollbar">
              <table className="w-full text-left border-collapse min-w-[1120px]">
                <thead>
                  <tr className="text-[10px] uppercase font-black tracking-wider text-slate-500 bg-slate-50 border-b border-slate-200">
                    <th className="p-3.5">Claim Details</th>
                    <th className="p-3.5">Project & PM</th>
                    <th className="p-3.5">Employee / Vendor</th>
                    <th className="p-3.5">Category</th>
                    <th className="p-3.5 text-right">Amount Claimed</th>
                    <th className="p-3.5">PM & Accounts Payout</th>
                    <th className="p-3.5">Client Billing Recovery</th>
                    <th className="p-3.5 text-center">Receipt</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs text-slate-700">
                  {claimsLoading ? (
                    <tr>
                      <td colSpan="8" className="p-8 text-center text-slate-400">Loading site expense ledger...</td>
                    </tr>
                  ) : filteredClaims.length === 0 ? (
                    <tr>
                      <td colSpan="8" className="p-8 text-center text-slate-400 text-sm">No site expense claims found for this filter.</td>
                    </tr>
                  ) : (
                    filteredClaims.map((claim) => {
                      const isVendor = claim.expense_type === 'Vendor' || String(claim.emp_code || '').startsWith('VND-');
                      const pName = resolveProjectName(claim.project_code, claim.project_name);
                      return (
                        <tr key={claim.id} className="hover:bg-slate-50/70 transition-colors">
                          <td className="p-3.5">
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono font-black text-[#2c2a57]">{claim.claim_number}</span>
                              <span className={`text-[9px] font-black uppercase px-1.5 py-0.5 rounded flex items-center gap-0.5 ${isVendor ? 'bg-slate-800 text-white' : 'bg-indigo-100 text-indigo-700'}`}>
                                {isVendor ? <Building2 size={9} /> : <User size={9} />}
                                {isVendor ? 'Vendor' : 'Emp'}
                              </span>
                            </div>
                            <span className="text-[10px] text-slate-400 block mt-0.5">{claim.created_at}</span>
                          </td>
                          <td className="p-3.5">
                            <span className="font-bold text-[#2c2a57] block">{claim.project_code}</span>
                            {pName && <span className="text-[10px] text-slate-500 block truncate max-w-[180px]">{pName}</span>}
                            {claim.project_manager_name && (
                              <span className="text-[9px] font-bold text-indigo-500 uppercase block mt-0.5">PM: {claim.project_manager_name}</span>
                            )}
                          </td>
                          <td className="p-3.5">
                            {isVendor ? (
                              <>
                                <span className="font-bold text-slate-800 block">{claim.vendor_name || claim.emp_name}</span>
                                <span className="text-[10px] text-slate-400 font-mono">Bill: {claim.vendor_invoice_no || String(claim.emp_code || '').replace('VND-', '')}</span>
                              </>
                            ) : (
                              <>
                                <span className="font-bold text-slate-800 block">{claim.emp_name}</span>
                                <span className="text-[10px] text-slate-400 font-mono">{claim.emp_code}</span>
                              </>
                            )}
                          </td>
                          <td className="p-3.5">
                            <span className="text-[10px] font-bold text-slate-700 bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
                              {claim.expense_category}
                            </span>
                          </td>
                          <td className="p-3.5 text-right font-mono font-black text-slate-900">
                            ₹{parseFloat(claim.total_amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                          </td>
                          <td className="p-3.5">
                            {claim.status === "Pending PM Approval" ? (
                              <span className="text-[10px] font-bold text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded border border-indigo-200">
                                Pending PM Approval
                              </span>
                            ) : claim.status === "Rejected by PM" ? (
                              <span className="text-[10px] font-bold text-rose-700 bg-rose-50 px-2 py-0.5 rounded border border-rose-200">
                                Rejected by PM
                              </span>
                            ) : claim.status === "Pending Accounts" ? (
                              <span className="text-[10px] font-bold text-amber-600 bg-amber-50 px-2 py-0.5 rounded border border-amber-200">
                                PM Approved • Pending Accounts
                              </span>
                            ) : (
                              <div>
                                <span className="font-mono text-[11px] font-bold text-emerald-700 block">
                                  {claim.neft_utr === 'DISBURSED-PENDING-UTR' ? 'Disbursed (UTR Pending)' : (claim.neft_utr || 'Disbursed')}
                                </span>
                                <span className="text-[9px] text-slate-400">Paid: {claim.paid_date || 'Recorded'}</span>
                              </div>
                            )}
                          </td>
                          <td className="p-3.5">
                            {claim.status === "Rejected by PM" ? (
                              <span className="text-[10px] text-slate-400 italic">Cancelled</span>
                            ) : !claim.is_billable_to_client ? (
                              <span className="text-[10px] font-bold text-slate-400 bg-slate-50 px-2 py-0.5 rounded border border-slate-200">Company Cost</span>
                            ) : claim.is_recovered ? (
                              <span className="text-[10px] font-black text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                                ✓ Recovered ({claim.recovered_date})
                              </span>
                            ) : claim.client_invoice_no && claim.client_invoice_no !== "Not Invoiced" ? (
                              <div>
                                <span className="text-[10px] font-bold text-indigo-700 block">Inv: {claim.client_invoice_no}</span>
                                <span className="text-[9px] text-amber-600 font-bold">Awaiting Client Payment</span>
                              </div>
                            ) : (
                              <span className="text-[10px] font-bold text-amber-600">Pending Invoicing</span>
                            )}
                          </td>
                          <td className="p-3.5 text-center">
                            {claim.receipt_url && (
                              <button 
                                onClick={() => handlePreviewFile(claim.receipt_url, `Receipt: ${claim.claim_number}`)}
                                className="p-1.5 text-slate-500 hover:text-indigo-600 bg-slate-50 hover:bg-indigo-50 rounded border border-slate-200 cursor-pointer"
                                title="View Attached Bill Receipt"
                              >
                                <ExternalLink size={14} />
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {/* TAB 3: ACTIVE CONTRACTS & RENEWALS DASHBOARD */}
      {activeMasterTab === 'renewals' && !isSiteCoordinator && (
        <div className="space-y-6 animate-in fade-in duration-300">
          <div className="bg-indigo-50 border border-indigo-200 p-5 rounded-xl">
            <h2 className="font-black text-indigo-900 flex items-center gap-2"><RefreshCw size={18}/> Contract Expiry Monitor</h2>
            <p className="text-sm text-indigo-700 mt-1">Displays recurring leases (Vehicles, Accommodation, Subscriptions) expiring in the next 45 days.</p>
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {expiringContracts.length === 0 ? (
              <Card className="p-12 text-center text-slate-400 border-dashed border-2 col-span-full">
                No active contracts are expiring within the next 45 days.
              </Card>
            ) : (
              expiringContracts.map((contract) => {
                const isCritical = contract.days_remaining <= 15;
                
                return (
                  <Card key={contract.po_number} className={`p-0 overflow-hidden border-2 ${isCritical ? 'border-rose-300' : 'border-amber-200'}`}>
                    <div className={`p-3 text-white flex justify-between items-center ${isCritical ? 'bg-rose-600' : 'bg-amber-500'}`}>
                      <span className="font-black text-xs uppercase tracking-wider flex items-center gap-1.5">
                        <AlertTriangle size={14}/> {isCritical ? "CRITICAL: Expiring Very Soon" : "Action Required: Expiring Soon"}
                      </span>
                      <span className="font-bold text-sm">{contract.days_remaining} Days Left</span>
                    </div>
                    <div className="p-5 space-y-4">
                      <div>
                        <div className="flex justify-between items-start mb-1">
                          <span className="font-black text-[#2c2a57] font-mono">{contract.po_number}</span>
                          <span className="text-[10px] font-bold text-slate-500 bg-slate-100 px-2 py-0.5 rounded uppercase">{contract.category}</span>
                        </div>
                        <p className="text-sm font-bold text-slate-800">{contract.project_name}</p>
                        <p className="text-xs text-slate-500 truncate mt-0.5">Vendor: {contract.vendor_name}</p>
                      </div>
                      <div className="bg-slate-50 p-3 rounded-lg border border-slate-200 grid grid-cols-2 gap-3 text-xs">
                        <div>
                          <span className="text-[9px] font-bold uppercase text-slate-400 block">Current Expiry Date</span>
                          <span className={`font-black ${isCritical ? 'text-rose-600' : 'text-slate-800'}`}>{contract.end_date}</span>
                        </div>
                        <div>
                          <span className="text-[9px] font-bold uppercase text-slate-400 block">Monthly Run Rate</span>
                          <span className="font-bold text-slate-800">₹{contract.monthly_rate.toLocaleString('en-IN')}</span>
                        </div>
                      </div>
                      
                      {/* Renewal Form */}
                      {isManagerOrDirector && (
                        <div className="pt-2 border-t border-slate-100 space-y-3">
                          <p className="text-[10px] font-black uppercase text-indigo-600 tracking-wider">Execute Renewal Extension</p>
                          <div className="grid grid-cols-2 gap-2">
                            <Input 
                              type="number" 
                              placeholder="Months to Add (e.g. 6)" 
                              value={renewalForm[contract.po_number]?.months || ''}
                              onChange={(e) => setRenewalForm(prev => ({...prev, [contract.po_number]: {...prev[contract.po_number], months: e.target.value}}))}
                            />
                            <Input 
                              type="date" 
                              label="New End Date"
                              value={renewalForm[contract.po_number]?.endDate || ''}
                              onChange={(e) => setRenewalForm(prev => ({...prev, [contract.po_number]: {...prev[contract.po_number], endDate: e.target.value}}))}
                            />
                          </div>
                          <Input 
                            placeholder="Reason for extension / performance remarks..." 
                            value={renewalForm[contract.po_number]?.remarks || ''}
                            onChange={(e) => setRenewalForm(prev => ({...prev, [contract.po_number]: {...prev[contract.po_number], remarks: e.target.value}}))}
                          />
                          <Button 
                            variant="primary" 
                            className="w-full text-xs py-2 bg-indigo-600 hover:bg-indigo-700"
                            onClick={() => handleRenewSubmit(contract.po_number)}
                          >
                            Confirm Extension & Increase Cap
                          </Button>
                        </div>
                      )}
                    </div>
                  </Card>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* SUB-VIEW: SYSTEM PO DOCUMENT PREVIEW */}
      {selectedPoForView && (
        <div className="space-y-4 animate-in fade-in duration-200 pb-10">
          <div className="flex justify-between items-center bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
            <button onClick={() => setSelectedPoForView(null)} className="flex items-center space-x-2 text-sm font-bold text-slate-500 hover:text-[#2c2a57] transition-colors cursor-pointer">
              <ArrowLeft size={16} /> <span>Return to Ledger</span>
            </button>
            <Button variant="primary" onClick={() => window.print()} className="shadow-sm bg-[#0b9c54] hover:bg-emerald-600">
              <Printer size={16} className="mr-2 hidden sm:inline" /> <span>Print Document</span>
            </Button>
          </div>
          <div className="bg-white p-6 sm:p-12 mx-auto border border-slate-200 shadow-lg max-w-4xl text-sm text-slate-800 font-sans overflow-x-auto">
            <div className="min-w-[600px]">
              <div className="flex justify-between items-start border-b-[3px] border-[#2c2a57] pb-6 mb-8">
                <div>
                  <h1 className="text-4xl font-black text-[#2c2a57] tracking-tighter">AARVI ENCON</h1>
                  <p className="text-[10px] text-slate-500 font-bold tracking-[0.2em] uppercase mt-1">
                    {selectedPoForView.arc_number ? `ARC Call-Off Order (${selectedPoForView.arc_number})` : 'Official Purchase Order'}
                  </p>
                </div>
                <div className="text-right">
                  <h2 className="text-2xl font-bold text-slate-900">{selectedPoForView.po_number}</h2>
                  <p className="text-xs text-slate-500 mt-1 font-mono">Date: {selectedPoForView.generated_at}</p>
                </div>
              </div>
              
              <div className="grid grid-cols-2 gap-12 mb-10">
                <div className="bg-slate-50 p-4 rounded-lg border border-slate-100">
                  <h3 className="text-[10px] font-black uppercase text-indigo-500 tracking-wider mb-2">To Vendor</h3>
                  <p className="font-extrabold text-slate-900 text-base">{selectedPoForView.vendor_name}</p>
                  <p className="text-slate-600 text-xs mt-1.5 whitespace-pre-wrap">{selectedPoForView.vendor_address || "Address Not Available"}</p>
                </div>
                <div className="bg-emerald-50/50 p-4 rounded-lg border border-emerald-100/50">
                  <h3 className="text-[10px] font-black uppercase text-[#0b9c54] tracking-wider mb-2">Project Destination</h3>
                  <p className="font-extrabold text-slate-900 text-base">{selectedPoForView.project_name}</p>
                  <p className="text-slate-600 text-xs mt-1 font-mono">Project Code: {selectedPoForView.project_code}</p>
                </div>
              </div>

              <table className="w-full text-left mb-8 border-collapse">
                <thead>
                  <tr className="bg-slate-800 text-white text-[10px] uppercase tracking-wider">
                    <th className="py-2.5 px-3 text-center w-12">Sr.</th>
                    <th className="py-2.5 px-3">Description & Specifications</th>
                    <th className="py-2.5 px-3 text-center w-20">Qty</th>
                    <th className="py-2.5 px-3 text-right w-32">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {poItems.map((item, i) => (
                    <tr key={i} className="text-xs border-b border-slate-200">
                      <td className="py-3 px-3 text-center text-slate-500 font-mono">{i + 1}</td>
                      <td className="py-3 px-3 font-bold text-slate-800">{item.product_description}</td>
                      <td className="py-3 px-3 text-center font-mono font-bold">{item.quantity || 1}</td>
                      <td className="py-3 px-3 text-right font-mono font-black text-slate-900">₹{(item.base_total_value || item.total_amount || 0).toLocaleString('en-IN', {minimumFractionDigits: 2})}</td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <div className="flex justify-end mb-10">
                <div className="w-72 space-y-2 text-xs bg-slate-50 p-4 rounded-xl border border-slate-200">
                  <div className="flex justify-between text-sm font-black text-[#2c2a57]">
                    <span>Grand Total:</span>
                    <span className="font-mono text-lg">₹{selectedPoForView.grand_total.toLocaleString('en-IN', {minimumFractionDigits: 2})}</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 1: MASTER SPEND LEDGER (VENDOR POs & ARC CALL-OFFS) */}
      {activeMasterTab === 'ledger' && !selectedPoForView && (
        <div className="animate-in fade-in duration-300">
          
          {/* MOBILE RESPONSIVE CARDS (Hidden on larger screens) */}
          <div className="md:hidden space-y-4">
            {filteredLedger.length === 0 ? (
               <Card className="p-8 text-center text-slate-400 text-sm border-dashed border-2">No orders match your search.</Card>
            ) : (
              filteredLedger.map((po) => {
                const isExpanded = !!expandedRows[po.po_number];
                const isEditingPI = !!editingInvoices[po.po_number];
                const isEditingTax = !!editingTaxInvoices[po.po_number];
                const piForm = invoiceForms[po.po_number] || {};
                const taxForm = taxInvoiceForms[po.po_number] || {};

                const total = po.grand_total || 0;
                const paid = po.disbursed_amount || 0;
                const pending = Math.max(0, total - paid);
                const progressPct = total > 0 ? Math.min(100, Math.round((paid / total) * 100)) : 0;
                
                const isDiscrepancy = po.status === 'Material Discrepancy Raised';
                const isShortage = po.status === 'Partially Delivered';
                const isDelivered = po.status === 'Delivered - GRN Logged';

                return (
                  <Card key={po.po_number} className="p-4 space-y-4 bg-white border-slate-200">
                    <div className="flex justify-between items-start border-b border-slate-100 pb-3">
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
                      </div>
                      <StatusBadge status={po.status} />
                    </div>
                    
                    <div className="grid grid-cols-2 gap-3 text-xs">
                      <div>
                        <span className="text-[9px] font-bold text-slate-400 uppercase block mb-0.5">Project</span>
                        <span className="font-bold text-slate-800 line-clamp-1">{po.project_code} — {po.project_name}</span>
                      </div>
                      <div>
                        <span className="text-[9px] font-bold text-slate-400 uppercase block mb-0.5">Vendor</span>
                        <span className="font-bold text-slate-800 line-clamp-1">{po.vendor_name}</span>
                      </div>
                      
                      <div className="col-span-2 bg-slate-50 p-3 rounded-lg border border-slate-200">
                        <div className="flex justify-between items-center text-xs mb-1">
                          <span className="font-bold text-slate-600">Total Amount:</span>
                          <span className="font-mono font-black text-slate-900">₹{total.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
                        </div>
                        <div className="w-full bg-slate-200 rounded-full h-1.5 my-2">
                          <div className={`h-1.5 rounded-full ${progressPct === 100 ? 'bg-emerald-500' : 'bg-indigo-500'}`} style={{ width: `${progressPct}%` }}></div>
                        </div>
                        <div className="flex justify-between text-[10px] font-bold">
                          <span className="text-emerald-600">Paid: ₹{paid.toLocaleString('en-IN')}</span>
                          <span className="text-rose-500">Pending: ₹{pending.toLocaleString('en-IN')}</span>
                        </div>
                        {po.balance_due_date && pending > 1 && (
                          <div className="mt-2 pt-1.5 border-t border-slate-200/80 flex justify-between items-center text-[10px]">
                            <span className="font-bold text-amber-700">Balance Due: {po.balance_due_date}</span>
                            {isPurchaseExecutive && po.status !== 'Balance Pending PM Approval' && paid > 0 && (
                              <button
                                type="button"
                                disabled={sendingBalancePo === po.po_number}
                                onClick={() => handleQuickSendBalanceToPM(po)}
                                className="font-bold text-white bg-[#2c2a57] px-2 py-0.5 rounded text-[9px]"
                              >
                                Send to PM
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                    
                    <button 
                      type="button"
                      onClick={() => toggleExpandRow(po.po_number, po.ticket_number)} 
                      className="w-full py-2 flex items-center justify-center gap-2 text-xs font-bold text-[#2c2a57] bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors border border-slate-200 cursor-pointer"
                    >
                      {isExpanded ? <ChevronUp size={14}/> : <ChevronDown size={14}/>} 
                      {isExpanded ? "Hide Details & Documents" : "View Details & Documents"}
                    </button>

                    {/* EXPANDED MOBILE VIEW */}
                    {isExpanded && (
                      <div className="pt-2 space-y-4 border-t border-slate-200 animate-in fade-in">
                        
                        {(isDiscrepancy || isShortage || isDelivered) && (
                           <div className={`p-3 rounded-xl border ${isDiscrepancy ? 'bg-rose-50 border-rose-200' : isShortage ? 'bg-amber-50 border-amber-200' : 'bg-emerald-50 border-emerald-200'}`}>
                              <span className={`text-[10px] font-black uppercase ${isDiscrepancy ? 'text-rose-800' : isShortage ? 'text-amber-800' : 'text-emerald-800'}`}>Delivery Status</span>
                              <p className="text-xs font-medium text-slate-800 mt-1">{rowLogs[po.po_number]?.find(l => l.action_taken.includes("Delivered") || l.action_taken.includes("ALERT"))?.remarks.split(' | ')[0]}</p>
                           </div>
                        )}

                        {/* RECURRING CONTRACT SUMMARY (Mobile) */}
                        {po.is_recurring && po.status !== 'Contract Terminated & Closed' && (() => {
                          const metrics = getLeaseMetrics(po);
                          return (
                            <div className="bg-purple-50/30 border border-purple-200 p-3 rounded-xl space-y-3 mb-3">
                              <div className="flex justify-between items-center text-xs">
                                <span className="font-bold text-purple-600 uppercase">Deposit Held</span>
                                <span className="font-mono font-black text-purple-900">₹{(metrics?.deposit || 0).toLocaleString('en-IN')}</span>
                              </div>
                              <div className="flex justify-between items-center text-xs border-t border-purple-100 pt-2">
                                <span className="font-bold text-purple-600 uppercase">Time Remaining</span>
                                <span className="font-black text-purple-900">{metrics?.monthsLeft || 0} Mos</span>
                              </div>
                              <div className="flex justify-between items-center text-xs border-t border-purple-100 pt-2">
                                <span className="font-bold text-indigo-600 uppercase">Total Contract Tenure</span>
                                <span className="font-black text-indigo-900">{po.contract_duration || 'N/A'} Mos</span>
                              </div>
                              <div className="flex justify-between items-center text-xs border-t border-purple-100 pt-2">
                                <span className="font-bold text-emerald-600 uppercase">Paid Till Now</span>
                                <span className="font-mono font-black text-emerald-700">₹{paid.toLocaleString('en-IN')}</span>
                              </div>
                              <div className="border-t border-purple-200 pt-3 flex justify-between items-center">
                                <div className="flex flex-col">
                                  <span className="text-[9px] font-bold text-slate-500 uppercase">Billing Cycle</span>
                                  <span className="text-xs font-bold text-[#2c2a57]">
                                    {editingBillingDate[po.po_number] ? 'Edit:' : `Every ${po.billing_trigger_date}th`}
                                  </span>
                                </div>
                                {editingBillingDate[po.po_number] ? (
                                   <div className="flex items-center gap-1.5">
                                     <input 
                                       type="number" min="1" max="28"
                                       value={billingDateForms[po.po_number] || po.billing_trigger_date || ''}
                                       onChange={(e) => setBillingDateForms(prev => ({...prev, [po.po_number]: e.target.value}))}
                                       className="w-12 px-1 py-1 border border-purple-300 rounded text-xs text-center outline-none"
                                     />
                                     <button onClick={() => handleBillingDateSubmit(po.po_number)} className="bg-emerald-500 text-white p-1 rounded hover:bg-emerald-600"><CheckCircle2 size={12} /></button>
                                     <button onClick={() => setEditingBillingDate(prev => ({...prev, [po.po_number]: false}))} className="bg-slate-200 text-slate-600 p-1 rounded hover:bg-slate-300"><X size={12} /></button>
                                   </div>
                                 ) : (
                                   canViewAll && ( 
                                     <button 
                                       onClick={() => {
                                         setEditingBillingDate(prev => ({...prev, [po.po_number]: true}));
                                         setBillingDateForms(prev => ({...prev, [po.po_number]: po.billing_trigger_date}));
                                       }} 
                                       className="text-purple-600 bg-white p-1.5 rounded border border-purple-200 shadow-3xs cursor-pointer"
                                     >
                                       <Edit size={12} />
                                     </button>
                                   )
                                 )}
                              </div>
                            </div>
                          );
                        })()}

                        {/* MOBILE DOCUMENTS & INVOICE UPLOADERS */}
                        <div className="bg-slate-50 p-3 rounded-xl border border-slate-200 space-y-2.5">
                          <span className="text-[10px] font-black uppercase text-slate-500 tracking-wider">Documents & Invoices</span>
                          <div className="flex flex-col gap-2">
                            {/* PO Document (View Only on Mobile; Signed PO remains Purchase-only) */}
                            {po.signed_po_url ? (
                              <button type="button" onClick={() => handlePreviewFile(po.signed_po_url, `Signed PO: ${po.po_number}`)} className="text-[10px] font-bold text-indigo-700 bg-white border border-indigo-200 px-3 py-2 rounded-lg hover:bg-indigo-50 flex justify-between items-center cursor-pointer">
                                <span>Signed PO</span><ExternalLink size={12}/>
                              </button>
                            ) : (
                              <button type="button" onClick={() => openPoDocumentSection(po)} className="text-[10px] font-bold text-slate-700 bg-white border border-slate-200 px-3 py-2 rounded-lg hover:bg-slate-100 flex justify-between items-center cursor-pointer">
                                <span>View System PO</span><ExternalLink size={12}/>
                              </button>
                            )}

                            {/* Mobile PI View / Upload */}
                            {isEditingPI && canUploadInvoices ? (
                              <div className="border border-amber-300 bg-white p-2.5 rounded-xl space-y-2">
                                <div className="flex justify-between items-center">
                                  <span className="text-[9px] font-black uppercase text-amber-600">Upload Proforma Inv</span>
                                  <button type="button" onClick={() => toggleEditInvoice(po.po_number)} className="text-slate-400 hover:text-rose-500"><X size={12} /></button>
                                </div>
                                <div className="grid grid-cols-2 gap-2">
                                  <input type="text" value={piForm.invoice_no || ''} onChange={(e) => handleInputChange(po.po_number, 'invoice_no', e.target.value)} placeholder="Inv No." className="bg-slate-50 border border-slate-200 rounded px-2 py-1 text-[10px] outline-none" />
                                  <input type="text" value={piForm.invoice_date || ''} onChange={(e) => handleInputChange(po.po_number, 'invoice_date', e.target.value)} placeholder="DD-MM-YYYY" className="bg-slate-50 border border-slate-200 rounded px-2 py-1 text-[10px] outline-none" />
                                </div>
                                <input type="text" value={piForm.payment_terms || ''} onChange={(e) => handleInputChange(po.po_number, 'payment_terms', e.target.value)} placeholder="Payment Terms" className="w-full bg-slate-50 border border-slate-200 rounded px-2 py-1 text-[10px] outline-none" />
                                <div className="flex items-center justify-between pt-1">
                                  <label className="cursor-pointer text-[9px] font-bold text-amber-700 bg-amber-50 px-2 py-1 rounded flex items-center">
                                    <input type="file" accept=".pdf,.png,.jpg,.jpeg" onChange={(e) => handleFileChange(po.po_number, e)} className="hidden" />
                                    <UploadCloud size={10} className="mr-1"/> {piForm.file ? piForm.file.name.slice(0, 14) : "Attach PI"}
                                  </label>
                                  <button type="button" onClick={() => handleSaveInvoiceDetails(po.po_number)} className="bg-amber-500 text-white font-bold text-[9px] px-3 py-1 rounded">Submit</button>
                                </div>
                              </div>
                            ) : po.proforma_invoice_url ? (
                              <div className="bg-white border border-amber-200 px-3 py-2 rounded-lg flex justify-between items-center">
                                <div>
                                  <span className="text-[10px] font-bold text-amber-700 block">PI {po.invoice_no ? `(${po.invoice_no})` : ''}</span>
                                  {po.pi_uploaded_by && (
                                    <span className="text-[9px] text-slate-400">by {po.pi_uploaded_by} ({po.pi_uploaded_role || 'Staff'})</span>
                                  )}
                                </div>
                                <button type="button" onClick={() => handlePreviewFile(po.proforma_invoice_url, `Proforma Invoice: ${po.invoice_no || po.po_number}`)} className="text-[10px] font-black text-amber-700 flex items-center gap-1">
                                  View <ExternalLink size={11}/>
                                </button>
                              </div>
                            ) : canUploadInvoices ? (
                              <button type="button" onClick={() => toggleEditInvoice(po.po_number)} className="text-[10px] font-bold text-amber-700 bg-white border border-dashed border-amber-300 px-3 py-2 rounded-lg text-left">
                                + Upload Proforma Invoice (PI)
                              </button>
                            ) : null}

                            {/* Mobile Tax Invoice View / Upload */}
                            {isEditingTax && canUploadInvoices ? (
                              <div className="border border-emerald-300 bg-white p-2.5 rounded-xl space-y-2">
                                <div className="flex justify-between items-center">
                                  <span className="text-[9px] font-black uppercase text-emerald-600">Upload Tax Invoice</span>
                                  <button type="button" onClick={() => toggleEditTaxInvoice(po.po_number)} className="text-slate-400 hover:text-rose-500"><X size={12} /></button>
                                </div>
                                <div className="grid grid-cols-2 gap-2">
                                  <input type="text" value={taxForm.tax_invoice_no || ''} onChange={(e) => handleTaxInputChange(po.po_number, 'tax_invoice_no', e.target.value)} placeholder="Tax Inv No." className="bg-slate-50 border border-slate-200 rounded px-2 py-1 text-[10px] outline-none" />
                                  <input type="text" value={taxForm.tax_invoice_date || ''} onChange={(e) => handleTaxInputChange(po.po_number, 'tax_invoice_date', e.target.value)} placeholder="DD-MM-YYYY" className="bg-slate-50 border border-slate-200 rounded px-2 py-1 text-[10px] outline-none" />
                                </div>
                                <div className="flex items-center justify-between pt-1">
                                  <label className="cursor-pointer text-[9px] font-bold text-emerald-700 bg-emerald-50 px-2 py-1 rounded flex items-center">
                                    <input type="file" accept=".pdf,.png,.jpg,.jpeg" onChange={(e) => handleTaxFileChange(po.po_number, e)} className="hidden" />
                                    <UploadCloud size={10} className="mr-1"/> {taxForm.file ? taxForm.file.name.slice(0, 14) : "Attach Tax Inv"}
                                  </label>
                                  <button type="button" onClick={() => handleSaveTaxInvoiceDetails(po.po_number)} className="bg-[#0b9c54] text-white font-bold text-[9px] px-3 py-1 rounded">Submit</button>
                                </div>
                              </div>
                            ) : po.tax_invoice_url ? (
                              <div className="bg-white border border-emerald-200 px-3 py-2 rounded-lg flex justify-between items-center">
                                <div>
                                  <span className="text-[10px] font-bold text-emerald-700 block">Tax Inv {po.tax_invoice_no ? `(${po.tax_invoice_no})` : ''}</span>
                                  {po.tax_invoice_uploaded_by && (
                                    <span className="text-[9px] text-slate-400">by {po.tax_invoice_uploaded_by} ({po.tax_invoice_uploaded_role || 'Staff'})</span>
                                  )}
                                </div>
                                <button type="button" onClick={() => handlePreviewFile(po.tax_invoice_url, `Tax Invoice: ${po.tax_invoice_no || po.po_number}`)} className="text-[10px] font-black text-emerald-700 flex items-center gap-1">
                                  View <ExternalLink size={11}/>
                                </button>
                              </div>
                            ) : canUploadInvoices ? (
                              <button type="button" onClick={() => toggleEditTaxInvoice(po.po_number)} className="text-[10px] font-bold text-emerald-700 bg-white border border-dashed border-emerald-300 px-3 py-2 rounded-lg text-left">
                                + Upload Final Tax Invoice
                              </button>
                            ) : null}
                          </div>
                        </div>

                        <div className="space-y-2">
                          <span className="text-[10px] font-black uppercase text-slate-500 tracking-wider flex justify-between items-center">
                            Ordered Items
                            {isManagerOrDirector && ['VEHICLE', 'ACCOMMODATION', 'SUBSCRIPTION'].includes(po.category) && po.status !== 'Contract Terminated & Closed' && (
                              <button 
                                onClick={() => handleTruncatePO(po.po_number)}
                                className="text-[9px] bg-rose-50 text-rose-600 border border-rose-200 px-2 py-1 rounded flex items-center gap-1 hover:bg-rose-600 hover:text-white transition-colors cursor-pointer"
                              >
                                <Scissors size={10} /> Truncate Contract
                              </button>
                            )}
                          </span>
                          <div className="flex flex-col gap-2">
                            {(po.items || []).map((item, idx) => (
                              <div key={idx} className="bg-white border border-slate-200 p-2.5 rounded-lg flex justify-between items-center text-xs shadow-3xs">
                                <span className="font-bold text-slate-700 truncate pr-2">{item.desc}</span>
                                <span className="font-mono font-black text-[#0b9c54] bg-emerald-50 px-2 py-0.5 rounded border border-emerald-100">Qty: {item.qty}</span>
                              </div>
                            ))}
                          </div>
                        </div>

                        <div className="space-y-2">
                          <span className="text-[10px] font-black uppercase text-slate-500 tracking-wider">Payment History</span>
                          <div className="flex flex-col gap-2">
                            {(rowLogs[po.po_number] || [])
                              .filter(l => l.action_taken.includes("Disbursement") || l.action_taken.includes("Payment") || l.action_taken.includes("Closure") || l.action_taken.includes("Renewed") || l.action_taken.includes("Balance"))
                              .map((log, idx) => (
                                <div key={idx} className={`p-2.5 border rounded-lg text-[10px] shadow-3xs ${log.action_taken.includes("Closure") ? "bg-rose-50 border-rose-200" : log.action_taken.includes("Renewed") ? "bg-indigo-50 border-indigo-200" : "bg-white border-slate-200"}`}>
                                  <p className={`font-bold ${log.action_taken.includes("Closure") ? "text-rose-900" : log.action_taken.includes("Renewed") ? "text-indigo-900" : "text-slate-800"}`}>{log.remarks.split(' | ')[0]}</p>
                                  <p className="text-[9px] text-slate-400 mt-1 font-mono">{log.timestamp.split(' ')[0]}</p>
                                  {log.remarks.includes('Proof File:') && (
                                    <button type="button" onClick={() => handlePreviewFile(log.remarks.split('Proof File: ')[1], `Bank Receipt: ${po.po_number}`)} className="mt-2 text-indigo-600 bg-indigo-50 hover:bg-indigo-100 px-2 py-1 rounded inline-flex items-center gap-1 font-bold transition-colors cursor-pointer">
                                      <Paperclip size={10} /> View Bank Receipt
                                    </button>
                                  )}
                                </div>
                              ))}
                          </div>
                        </div>
                      </div>
                    )}
                  </Card>
                );
              })
            )}
          </div>

          {/* DESKTOP RESPONSIVE TABLE (Hidden on Mobile) */}
          <Card className="hidden md:block overflow-hidden border-slate-200 shadow-sm bg-white">
            <div className="overflow-x-auto custom-scrollbar">
              <table className="w-full text-left border-collapse min-w-[1200px]">
                <thead>
                  <tr className="text-[10px] uppercase font-black tracking-wider text-slate-500 bg-slate-50 border-b border-slate-200">
                    <th className="p-4 w-12 text-center"></th>
                    <th className="p-4 w-44">Order Info</th>
                    <th className="p-4 w-48">Project</th>
                    <th className="p-4 w-52">Vendor</th>
                    <th className="p-4 w-56">Financials & Clause</th>
                    <th className="p-4 w-[390px]">Documents</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs text-slate-700">
                  {filteredLedger.length === 0 ? (
                     <tr>
                        <td colSpan="6" className="p-8 text-center text-slate-400 text-sm">No orders match your search.</td>
                     </tr>
                  ) : (
                    filteredLedger.map((po) => {
                      const isExpanded = !!expandedRows[po.po_number];
                      
                      const isEditingPI = !!editingInvoices[po.po_number];
                      const isEditingTax = !!editingTaxInvoices[po.po_number];
                      const isEditingPO = !!editingPOs[po.po_number];
                      
                      const piForm = invoiceForms[po.po_number] || {};
                      const taxForm = taxInvoiceForms[po.po_number] || {};
                      const poFileForm = poFileForms[po.po_number] || {};
                      
                      // Check GRN Status
                      const isDiscrepancy = po.status === 'Material Discrepancy Raised';
                      const isShortage = po.status === 'Partially Delivered';
                      const isDelivered = po.status === 'Delivered - GRN Logged';
                      const hasGrn = isDiscrepancy || isShortage || isDelivered;
                      
                      const poLogs = rowLogs[po.po_number] || [];
                      const grnLogEntry = poLogs.find(l => 
                        l.action_taken.includes("Material Delivered") || 
                        l.action_taken.includes("Partial Delivery") || 
                        l.action_taken.includes("CRITICAL ALERT")
                      );

                      // Financial Progress Math
                      const total = po.grand_total || 0;
                      const paid = po.disbursed_amount || 0;
                      const pending = Math.max(0, total - paid);
                      const progressPct = total > 0 ? Math.min(100, Math.round((paid / total) * 100)) : 0;

                      return (
                        <React.Fragment key={po.po_number}>
                          <tr className={`transition-colors ${isExpanded ? 'bg-indigo-50/10' : 'hover:bg-slate-50/60'}`}>
                            
                            {/* Expand Button */}
                            <td className="p-4 text-center align-top">
                              <button onClick={() => toggleExpandRow(po.po_number, po.ticket_number)} className={`p-1.5 border rounded-lg shadow-3xs transition-colors cursor-pointer ${isExpanded ? 'bg-[#2c2a57] text-white border-[#2c2a57]' : 'text-slate-400 bg-white hover:text-[#2c2a57]'}`}>
                                {isExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                              </button>
                            </td>
                            
                            {/* Order Info */}
                            <td className="p-4 space-y-1 align-top">
                              <div className={`font-mono font-black text-sm ${isDiscrepancy ? 'text-rose-700' : 'text-[#2c2a57]'}`}>{po.po_number}</div>
                              {po.arc_number && (
                                <span className="inline-flex items-center gap-1 text-[9px] font-black uppercase bg-emerald-100 text-emerald-800 border border-emerald-200 px-1.5 py-0.5 rounded">
                                  <Layers size={10} /> {po.arc_number}
                                </span>
                              )}
                              <div className="text-[10px] text-slate-400 font-mono mt-0.5">{po.ticket_number}</div>
                              <div className="flex items-center space-x-1.5 text-[10px] text-slate-500 font-mono mt-1.5">
                                <Calendar size={10} className="text-[#0b9c54]" /> <span>{(po.generated_at || '').split(' ')[0]}</span>
                              </div>
                            </td>
                            
                            {/* Project Scope */}
                            <td className="p-4 space-y-1 align-top">
                              <div><strong className="text-slate-900">{po.project_code}</strong></div>
                              <div className="text-[10px] text-slate-500 truncate w-40" title={po.project_name}>{po.project_name}</div>
                              <div className="text-[9px] font-bold text-indigo-500 uppercase mt-1">PM: {po.project_manager}</div>
                              
                              <div className={`mt-2 text-[9px] font-bold px-2 py-0.5 rounded w-max uppercase tracking-wider ${
                                isDiscrepancy ? 'bg-rose-100 text-rose-800 border border-rose-200 animate-pulse' : 
                                isShortage ? 'bg-amber-100 text-amber-800 border border-amber-200' : 
                                isDelivered ? 'bg-emerald-100 text-emerald-800 border border-emerald-200' : 
                                'bg-slate-100 text-slate-700 border border-slate-200'
                              }`}>
                                {po.status}
                              </div>
                            </td>

                            {/* Vendor */}
                            <td className="p-4 space-y-0.5 leading-tight align-top">
                              <div className="font-extrabold text-slate-800 uppercase line-clamp-2 pr-2" title={po.vendor_name}>{po.vendor_name}</div>
                              <div className="text-[9px] font-mono text-slate-400 mt-1 truncate max-w-[150px]">{po.vendor_email}</div>
                            </td>
                            
                            {/* Financials with Mini-Tracker & Milestone Info */}
                            <td className="p-4 align-top pr-6">
                               <div className="flex justify-between items-center text-xs mb-1">
                                  <span className="font-black text-slate-900">₹{total.toLocaleString('en-IN')}</span>
                               </div>
                               {/* Progress Bar */}
                               <div className="w-full bg-slate-200 rounded-full h-1.5 my-1.5 overflow-hidden">
                                  <div className={`h-1.5 rounded-full transition-all duration-500 ${progressPct === 100 ? 'bg-emerald-500' : 'bg-indigo-500'}`} style={{ width: `${progressPct}%` }}></div>
                               </div>
                               <div className="flex justify-between text-[9px] font-bold mt-1">
                                  <span className="text-emerald-600">Paid: ₹{paid.toLocaleString('en-IN')}</span>
                                  <span className="text-rose-500">Pending: ₹{pending.toLocaleString('en-IN')}</span>
                               </div>
                               <div className="text-[9px] font-semibold text-slate-500 mt-1.5 truncate max-w-[190px]" title={po.payment_terms}>
                                 {po.payment_terms}
                               </div>
                               {po.balance_due_date && pending > 1 && (
                                 <div className="mt-1.5 flex items-center justify-between gap-1 bg-amber-50 border border-amber-200 px-2 py-1 rounded">
                                   <span className="text-[9px] font-black text-amber-800">Due: {po.balance_due_date}</span>
                                   {isPurchaseExecutive && po.status !== 'Balance Pending PM Approval' && paid > 0 && (
                                     <button
                                       type="button"
                                       disabled={sendingBalancePo === po.po_number}
                                       onClick={() => handleQuickSendBalanceToPM(po)}
                                       className="text-[9px] font-bold bg-[#2c2a57] hover:bg-slate-800 text-white px-1.5 py-0.5 rounded flex items-center gap-0.5 cursor-pointer"
                                       title="Send pending balance & payment history to Project Manager"
                                     >
                                       <Send size={8} /> PM Gate
                                     </button>
                                   )}
                                 </div>
                               )}
                            </td>
                            
                            {/* Documents (Vault & Uploaders) */}
                            <td className="p-3 bg-slate-50/50 border-l border-slate-200 align-top">
                              <div className="flex flex-col gap-2 relative">
                                
                                {/* 1. Signed PO — STRICTLY LOCKED TO PURCHASE EXECUTIVE */}
                                {isEditingPO && isPurchaseExecutive ? (
                                  <div className="border border-indigo-300 bg-white p-2.5 rounded-xl shadow-md space-y-2 z-10">
                                    <div className="flex justify-between items-center mb-1">
                                      <span className="text-[9px] font-black uppercase text-indigo-700">Upload Signed PO</span>
                                      <button onClick={() => toggleEditPO(po.po_number)} className="text-slate-400 hover:text-rose-500 cursor-pointer"><X size={12} /></button>
                                    </div>
                                    <div className="flex items-center justify-between mt-1 pt-1 border-t border-slate-100">
                                      <label className="cursor-pointer text-[9px] font-bold text-indigo-700 bg-indigo-50 px-2 py-1 rounded hover:bg-indigo-100 flex items-center">
                                        <input type="file" accept=".pdf,.png,.jpg,.jpeg,.doc,.docx" onChange={(e) => handlePoFileChange(po.po_number, e)} className="hidden" />
                                        <UploadCloud size={10} className="mr-1"/> {poFileForm.file ? "Change File" : "Attach File"}
                                      </label>
                                      <button onClick={() => handleSaveSignedPo(po.po_number)} className="bg-[#2c2a57] hover:bg-indigo-900 text-white font-bold text-[9px] px-3 py-1 rounded cursor-pointer">Submit</button>
                                    </div>
                                  </div>
                                ) : (
                                  <div className="flex justify-between items-center bg-white border border-slate-200 px-2.5 py-1.5 rounded-lg shadow-3xs group">
                                    <span className="text-[10px] font-bold text-slate-600 flex items-center gap-1.5"><FileText size={12} className="text-[#2c2a57]"/> Order Document</span>
                                    <div className="flex items-center gap-1.5">
                                      <button type="button" onClick={() => openPoDocumentSection(po)} className="text-[10px] font-black text-[#2c2a57] hover:underline px-1.5 py-0.5 bg-slate-100 rounded cursor-pointer">View PO</button>
                                      {po.signed_po_url ? (
                                        <button type="button" onClick={() => handlePreviewFile(po.signed_po_url, `Signed PO: ${po.po_number}`)} className="text-[10px] font-black text-emerald-700 hover:underline px-1.5 py-0.5 bg-emerald-50 rounded flex items-center gap-1 cursor-pointer">Signed</button>
                                      ) : (
                                        isPurchaseExecutive && <button onClick={() => toggleEditPO(po.po_number)} className="text-[9px] font-bold text-slate-400 hover:text-indigo-600 border border-dashed border-slate-300 rounded px-1.5 py-0.5 hover:border-indigo-400 bg-slate-50 cursor-pointer">+ Add Signed</button>
                                      )}
                                    </div>
                                  </div>
                                )}

                                {/* 2. Proforma Invoice (PI) — UNLOCKED FOR PURCHASE EXEC & SITE COORDINATOR */}
                                {isEditingPI && canUploadInvoices ? (
                                  <div className="border border-amber-300 bg-white p-2.5 rounded-xl shadow-md space-y-2 z-10">
                                    <div className="flex justify-between items-center mb-1">
                                      <span className="text-[9px] font-black uppercase text-amber-600">Upload Proforma / ARC Inv</span>
                                      <button onClick={() => toggleEditInvoice(po.po_number)} className="text-slate-400 hover:text-rose-500 cursor-pointer"><X size={12} /></button>
                                    </div>
                                    <div className="flex gap-2">
                                      <input type="text" value={piForm.invoice_no || ''} onChange={(e) => handleInputChange(po.po_number, 'invoice_no', e.target.value)} placeholder="Inv No." className="bg-slate-50 border border-slate-200 rounded px-2 py-1 text-[10px] w-1/2 outline-none" />
                                      <input type="text" value={piForm.invoice_date || ''} onChange={(e) => handleInputChange(po.po_number, 'invoice_date', e.target.value)} placeholder="DD-MM-YYYY" className="bg-slate-50 border border-slate-200 rounded px-2 py-1 text-[10px] w-1/2 outline-none" />
                                    </div>
                                    <div className="flex gap-2 mt-1">
                                      <input type="text" value={piForm.payment_terms || ''} onChange={(e) => handleInputChange(po.po_number, 'payment_terms', e.target.value)} placeholder="Payment Terms" className="w-full bg-slate-50 border border-slate-200 rounded px-2 py-1 text-[10px] outline-none" />
                                    </div>
                                    <div className="flex items-center justify-between mt-1 pt-2 border-t border-slate-100">
                                      <label className="cursor-pointer text-[9px] font-bold text-amber-700 bg-amber-50 px-2 py-1 rounded hover:bg-amber-100 flex items-center">
                                        <input type="file" accept=".pdf,.png,.jpg,.jpeg" onChange={(e) => handleFileChange(po.po_number, e)} className="hidden" />
                                        <UploadCloud size={10} className="mr-1"/> {piForm.file ? piForm.file.name.slice(0, 14) : "Attach Inv"}
                                      </label>
                                      <button onClick={() => handleSaveInvoiceDetails(po.po_number)} className="bg-amber-500 hover:bg-amber-600 text-white font-bold text-[9px] px-4 py-1.5 rounded cursor-pointer">Submit</button>
                                    </div>
                                  </div>
                                ) : (
                                  <div className="bg-white border border-slate-200 px-2.5 py-1.5 rounded-lg shadow-3xs group">
                                    <div className="flex justify-between items-center">
                                      <span className="text-[10px] font-bold text-slate-600 flex items-center gap-1.5"><FileText size={12} className="text-amber-500"/> Proforma / ARC Inv</span>
                                      {po.proforma_invoice_url ? (
                                        <div className="flex items-center gap-1.5">
                                          <button type="button" onClick={() => handlePreviewFile(po.proforma_invoice_url, `Invoice: ${po.invoice_no || po.po_number}`)} className="text-[10px] font-black text-amber-600 hover:underline px-2 py-0.5 bg-amber-50 rounded cursor-pointer">View PI</button>
                                          {isPurchaseExecutive && (
                                            <button type="button" onClick={() => handleDeleteInvoiceFile(po.po_number)} className="text-slate-300 hover:text-rose-500 p-0.5 opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"><Trash2 size={12}/></button>
                                          )}
                                        </div>
                                      ) : (
                                        canUploadInvoices ? (
                                          <button type="button" onClick={() => toggleEditInvoice(po.po_number)} className="text-[9px] font-bold text-slate-400 hover:text-amber-600 border border-dashed border-slate-300 rounded px-1.5 py-0.5 bg-slate-50 cursor-pointer">+ Add Inv</button>
                                        ) : <span className="text-[9px] text-slate-400 italic">Not Uploaded</span>
                                      )}
                                    </div>
                                    {po.proforma_invoice_url && po.pi_uploaded_by && (
                                      <div className="text-[9px] text-slate-400 font-medium mt-0.5 pl-4">
                                        Uploaded by <span className="font-bold text-slate-600">{po.pi_uploaded_by}</span> ({po.pi_uploaded_role || 'Staff'})
                                      </div>
                                    )}
                                  </div>
                                )}

                                {/* 3. Final Tax Invoice — UNLOCKED FOR PURCHASE EXEC & SITE COORDINATOR */}
                                {isEditingTax && canUploadInvoices ? (
                                  <div className="border border-emerald-300 bg-white p-2.5 rounded-xl shadow-md space-y-2 z-10">
                                    <div className="flex justify-between items-center mb-1">
                                      <span className="text-[9px] font-black uppercase text-emerald-600">Upload Final Tax Invoice</span>
                                      <button type="button" onClick={() => toggleEditTaxInvoice(po.po_number)} className="text-slate-400 hover:text-rose-500 cursor-pointer"><X size={12} /></button>
                                    </div>
                                    <div className="flex gap-2">
                                      <input type="text" value={taxForm.tax_invoice_no || ''} onChange={(e) => handleTaxInputChange(po.po_number, 'tax_invoice_no', e.target.value)} placeholder="Tax Inv No." className="bg-slate-50 border border-slate-200 rounded px-2 py-1 text-[10px] w-1/2 outline-none" />
                                      <input type="text" value={taxForm.tax_invoice_date || ''} onChange={(e) => handleTaxInputChange(po.po_number, 'tax_invoice_date', e.target.value)} placeholder="DD-MM-YYYY" className="bg-slate-50 border border-slate-200 rounded px-2 py-1 text-[10px] w-1/2 outline-none" />
                                    </div>
                                    <div className="flex items-center justify-between mt-1 pt-1 border-t border-slate-100">
                                      <label className="cursor-pointer text-[9px] font-bold text-emerald-700 bg-emerald-50 px-2 py-1 rounded hover:bg-emerald-100 flex items-center">
                                        <input type="file" accept=".pdf,.png,.jpg,.jpeg" onChange={(e) => handleTaxFileChange(po.po_number, e)} className="hidden" />
                                        <UploadCloud size={10} className="mr-1"/> {taxForm.file ? taxForm.file.name.slice(0, 14) : "Attach Tax Inv"}
                                      </label>
                                      <button type="button" onClick={() => handleSaveTaxInvoiceDetails(po.po_number)} className="bg-[#0b9c54] text-white font-bold text-[9px] px-4 py-1.5 rounded cursor-pointer">Submit</button>
                                    </div>
                                  </div>
                                ) : (
                                  <div className="bg-white border border-slate-200 px-2.5 py-1.5 rounded-lg shadow-3xs group">
                                    <div className="flex justify-between items-center">
                                      <span className="text-[10px] font-bold text-slate-600 flex items-center gap-1.5"><FileText size={12} className="text-[#0b9c54]"/> Final Tax Invoice</span>
                                      {po.tax_invoice_url ? (
                                        <button type="button" onClick={() => handlePreviewFile(po.tax_invoice_url, `Tax Invoice: ${po.tax_invoice_no || po.po_number}`)} className="text-[10px] font-black text-emerald-700 hover:underline px-2 py-0.5 bg-emerald-50 rounded flex items-center gap-1 cursor-pointer">
                                          View
                                        </button>
                                      ) : (
                                        canUploadInvoices ? (
                                          <button type="button" onClick={() => toggleEditTaxInvoice(po.po_number)} className="text-[9px] font-bold text-slate-400 hover:text-emerald-600 border border-dashed border-slate-300 rounded px-1.5 py-0.5 bg-slate-50 cursor-pointer">+ Add Tax Inv</button>
                                        ) : <span className="text-[9px] text-slate-400 italic">Not Uploaded</span>
                                      )}
                                    </div>
                                    {po.tax_invoice_url && po.tax_invoice_uploaded_by && (
                                      <div className="text-[9px] text-slate-400 font-medium mt-0.5 pl-4">
                                        Uploaded by <span className="font-bold text-slate-600">{po.tax_invoice_uploaded_by}</span> ({po.tax_invoice_uploaded_role || 'Staff'})
                                      </div>
                                    )}
                                  </div>
                                )}
                                
                              </div>
                            </td>
                          </tr>

                          {/* EXPANDED SPLIT-PANE ROW (Desktop) */}
                          {isExpanded && (
                            <tr className="bg-slate-50/80 border-b-2 border-slate-200">
                              <td colSpan="6" className="p-6 pl-20">
                                
                                {/* Top Banner: GRN Status */}
                                {hasGrn && grnLogEntry && (
                                  <div className={`mb-6 p-4 rounded-xl border flex items-start gap-4 shadow-3xs ${isDiscrepancy ? 'bg-rose-50 border-rose-200' : isShortage ? 'bg-amber-50 border-amber-200' : 'bg-emerald-50 border-emerald-200'}`}>
                                    <div className={`p-2 rounded-full mt-1 ${isDiscrepancy ? 'bg-rose-100 text-rose-600' : isShortage ? 'bg-amber-100 text-amber-600' : 'bg-emerald-100 text-emerald-600'}`}>
                                      {isDiscrepancy ? <ShieldAlert size={24} /> : isShortage ? <AlertOctagon size={24} /> : <CheckCircle2 size={24} />}
                                    </div>
                                    <div className="flex-1">
                                      <h4 className={`text-sm font-black uppercase tracking-wider ${isDiscrepancy ? 'text-rose-800' : isShortage ? 'text-amber-800' : 'text-emerald-800'}`}>
                                        {grnLogEntry.action_taken}
                                      </h4>
                                      <p className="text-xs text-slate-700 mt-1 font-medium">{grnLogEntry.remarks.split(' | Proof')[0]}</p>
                                      <div className="flex items-center gap-4 mt-3">
                                        <span className="text-[10px] text-slate-500 font-mono bg-white px-2 py-1 rounded border border-slate-200">Inspector: {grnLogEntry.user_name} ({grnLogEntry.timestamp.split(' ')[0]})</span>
                                        
                                        {grnLogEntry.remarks.includes('Proof File:') && (
                                          <button type="button" onClick={() => handlePreviewFile(grnLogEntry.remarks.split('Proof File: ')[1], `GRN Proof: ${po.po_number}`)} className="text-[10px] font-bold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 px-3 py-1 rounded flex items-center gap-1 transition-colors cursor-pointer">
                                            <Paperclip size={12} /> View Inspector's Photo Proof
                                          </button>
                                        )}
                                      </div>
                                    </div>
                                  </div>
                                )}

                                {/* RECURRING CONTRACT: LIVE FINANCIAL SUMMARY & BILLING CONTROLS */}
                                {po.is_recurring && po.status !== 'Contract Terminated & Closed' && (() => {
                                  const metrics = getLeaseMetrics(po);
                                  return (
                                    <div className="mb-6 bg-purple-50/30 border border-purple-200 rounded-xl p-4 shadow-3xs flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                                      
                                      <div className="flex gap-6 items-center flex-wrap">
                                        <div className="flex flex-col">
                                          <span className="text-[10px] font-bold uppercase text-purple-600 tracking-wider">Deposit Held</span>
                                          <span className="font-mono font-black text-purple-900 text-lg">₹{(metrics?.deposit || 0).toLocaleString('en-IN')}</span>
                                        </div>
                                        
                                        <div className="flex flex-col border-l border-purple-200 pl-6">
                                          <span className="text-[10px] font-bold uppercase text-purple-600 tracking-wider">Time Remaining</span>
                                          <span className="font-black text-purple-900 text-lg">{metrics?.monthsLeft || 0} Mos</span>
                                        </div>
                                        
                                        <div className="flex flex-col border-l border-purple-200 pl-6">
                                          <span className="text-[10px] font-bold uppercase text-indigo-600 tracking-wider">Contract Tenure</span>
                                          <span className="font-black text-indigo-900 text-lg">{po.contract_duration || 'N/A'} Mos</span>
                                        </div>

                                        <div className="flex flex-col border-l border-purple-200 pl-6">
                                          <span className="text-[10px] font-bold uppercase text-emerald-600 tracking-wider">Total Paid Till Now</span>
                                          <span className="font-mono font-black text-emerald-700 text-lg">₹{paid.toLocaleString('en-IN')}</span>
                                        </div>
                                      </div>
                                      
                                      <div className="bg-white p-2.5 rounded-lg border border-purple-100 flex items-center gap-3 shadow-3xs">
                                         <div className="flex flex-col">
                                            <span className="text-[9px] font-bold uppercase text-slate-400 tracking-widest">Billing Cycle</span>
                                            <span className="font-bold text-[#2c2a57] text-xs mt-0.5">
                                              {editingBillingDate[po.po_number] ? 'Edit Day:' : `Every ${po.billing_trigger_date}th of month`}
                                            </span>
                                         </div>
                                         
                                         {editingBillingDate[po.po_number] ? (
                                           <div className="flex items-center gap-1.5 ml-2 border-l border-slate-100 pl-3">
                                             <input 
                                               type="number" 
                                               min="1" max="28"
                                               value={billingDateForms[po.po_number] || po.billing_trigger_date || ''}
                                               onChange={(e) => setBillingDateForms(prev => ({...prev, [po.po_number]: e.target.value}))}
                                               className="w-14 px-2 py-1 border border-purple-300 rounded text-xs text-center outline-none focus:border-purple-500"
                                             />
                                             <button onClick={() => handleBillingDateSubmit(po.po_number)} className="bg-emerald-500 text-white p-1 rounded hover:bg-emerald-600 transition-colors cursor-pointer">
                                               <CheckCircle2 size={14} />
                                             </button>
                                             <button onClick={() => setEditingBillingDate(prev => ({...prev, [po.po_number]: false}))} className="bg-slate-200 text-slate-600 p-1 rounded hover:bg-slate-300 transition-colors cursor-pointer">
                                               <X size={14} />
                                             </button>
                                           </div>
                                         ) : (
                                           canViewAll && ( 
                                             <button 
                                               onClick={() => {
                                                 setEditingBillingDate(prev => ({...prev, [po.po_number]: true}));
                                                 setBillingDateForms(prev => ({...prev, [po.po_number]: po.billing_trigger_date}));
                                               }} 
                                               className="text-purple-600 bg-purple-50 hover:bg-purple-100 p-1.5 rounded border border-purple-200 ml-2 transition-colors cursor-pointer"
                                               title="Edit Billing Date"
                                             >
                                               <Edit size={14} />
                                             </button>
                                           )
                                         )}
                                      </div>
                                    </div>
                                  );
                                })()}

                                {/* 50/50 Split Grid: Items & Payments */}
                                <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
                                  
                                  {/* Left Pane: Ordered Items */}
                                  <div className="space-y-3">
                                    <h4 className="text-[10px] font-black uppercase text-slate-400 tracking-widest border-b border-slate-200 pb-2 flex justify-between items-center">
                                      <span>Contract Scope & Items</span>
                                      
                                      {/* EARLY CLOSE BUTTON FOR PM/DIRECTORS */}
                                      {isManagerOrDirector && ['VEHICLE', 'ACCOMMODATION', 'SUBSCRIPTION'].includes(po.category) && po.status !== 'Contract Terminated & Closed' && (
                                        <button 
                                          onClick={() => handleTruncatePO(po.po_number)}
                                          className="text-[9px] bg-rose-50 text-rose-600 border border-rose-200 px-2 py-1 rounded flex items-center gap-1 hover:bg-rose-600 hover:text-white transition-colors cursor-pointer"
                                        >
                                          <Scissors size={10} /> Truncate & Close Contract
                                        </button>
                                      )}
                                    </h4>
                                    <div className="flex flex-col gap-2">
                                      {(po.items || []).map((item, idx) => (
                                        <div key={idx} className="bg-white border border-slate-200 px-4 py-2.5 rounded-xl flex justify-between items-center shadow-3xs transition-colors hover:border-[#2c2a57]/30">
                                          <div className="truncate pr-4 flex flex-col">
                                            <span className="font-bold text-slate-700 truncate" title={item.desc}>{item.desc}</span>
                                            {item.is_reimbursable && (
                                              <span className="text-[9px] text-cyan-600 font-extrabold uppercase mt-0.5">✓ Reimbursable</span>
                                            )}
                                          </div>
                                          <span className="font-mono font-black text-[#0b9c54] bg-emerald-50 px-3 py-1 rounded-lg text-xs border border-emerald-100">Qty: {item.qty}</span>
                                        </div>
                                      ))}
                                    </div>
                                  </div>

                                  {/* Right Pane: Payment History */}
                                  <div className="space-y-3">
                                    <div className="flex justify-between items-end border-b border-slate-200 pb-2">
                                      <h4 className="text-[10px] font-black uppercase text-indigo-400 tracking-widest">Payment Ledger</h4>
                                      <span className="text-[10px] font-bold text-slate-500">Balance: <span className="text-rose-500 font-mono">₹{pending.toLocaleString('en-IN')}</span></span>
                                    </div>
                                    <div className="flex flex-col gap-2">
                                      {(rowLogs[po.po_number] || [])
                                        .filter(l => l.action_taken.includes("Disbursement") || l.action_taken.includes("Payment") || l.action_taken.includes("Closure") || l.action_taken.includes("Renewed") || l.action_taken.includes("Billing Trigger Date") || l.action_taken.includes("Balance"))
                                        .map((log, idx) => {
                                          const logText = log.remarks.split(' | Proof')[0];
                                          const isFinal = logText.toLowerCase().includes("final") || logText.toLowerCase().includes("100%") || logText.toLowerCase().includes("closure");
                                          const isConfig = log.action_taken.includes("Billing");
                                          
                                          return (
                                            <div key={idx} className={`p-3 border rounded-xl shadow-3xs flex flex-col gap-2 ${log.action_taken.includes("Closure") ? "bg-rose-50 border-rose-200" : log.action_taken.includes("Renewed") ? "bg-indigo-50 border-indigo-200" : isConfig ? "bg-purple-50 border-purple-100" : "bg-white border-slate-200"}`}>
                                              <div className="flex justify-between items-start">
                                                <div className="flex gap-2">
                                                  <span className={`mt-1 h-2 w-2 rounded-full shrink-0 ${isFinal ? (log.action_taken.includes("Closure") ? 'bg-rose-500' : 'bg-emerald-500') : log.action_taken.includes("Renewed") ? 'bg-indigo-500' : isConfig ? 'bg-purple-400' : 'bg-amber-400'}`}></span>
                                                  <div>
                                                    <p className={`font-bold text-xs leading-snug ${log.action_taken.includes("Closure") ? "text-rose-900" : log.action_taken.includes("Renewed") ? "text-indigo-900" : isConfig ? "text-purple-800" : "text-slate-800"}`}>{logText}</p>
                                                    <p className="text-[10px] font-mono text-slate-400 mt-1">Date: {log.timestamp.split(' ')[0]} • Exec: {log.user_name}</p>
                                                  </div>
                                                </div>
                                              </div>
                                              
                                              {log.remarks.includes('Proof File:') && (
                                                <div className="flex justify-end pt-2 border-t border-slate-50">
                                                  <button type="button" onClick={() => handlePreviewFile(log.remarks.split('Proof File: ')[1], `Bank Receipt: ${po.po_number}`)} className="text-[10px] font-bold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 px-3 py-1 rounded flex items-center gap-1.5 transition-colors cursor-pointer">
                                                    <Wallet size={12} /> View Bank Transfer Receipt
                                                  </button>
                                                </div>
                                              )}
                                            </div>
                                          );
                                      })}
                                      {(rowLogs[po.po_number] || []).filter(l => l.action_taken.includes("Disbursement") || l.action_taken.includes("Payment") || l.action_taken.includes("Closure") || l.action_taken.includes("Balance")).length === 0 && (
                                         <div className="p-4 border-2 border-dashed border-slate-200 rounded-xl flex items-center justify-center text-slate-400 text-[11px] font-bold">
                                            No payments have been recorded yet.
                                         </div>
                                      )}
                                    </div>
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
        </div>
      )}
    </div>
  );
}