// src/components/SiteCoordinatorDashboard.jsx
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import axios from 'axios';
import * as XLSX from 'xlsx';
import {
  Plus, Trash2, Send, Clock, FileSpreadsheet, CheckCircle2,
  MessageSquare, Check, AlertTriangle, FileText, CheckCircle,
  Truck, UploadCloud, X, AlertOctagon, ShieldAlert, FileOutput,
  Building2, User, Lock, Download, Upload, Receipt, ExternalLink
} from 'lucide-react';
import { Card, Input, Button, StatusBadge } from './ui/SharedUI';

const API_BASE_URL = "https://aarvi-procure-system.onrender.com/api";

const createEmptyQuoteRow = () => ({
  vendor_name: '',
  total_price: '',
  unit_price: '',
  delivery_timeline: '',
  payment_terms: '',
  advance_percentage: 0,
  balance_due_days: 0,
  document_url: '',
  uploading: false,
  file_name: ''
});

export default function SiteCoordinatorDashboard({ currentUser }) {
  const storedSession = localStorage.getItem('aarvi_session') || sessionStorage.getItem('aarvi_session');
  const activeUser = currentUser || (storedSession ? JSON.parse(storedSession) : {});
  const currentUserId = activeUser.id;
  const currentUserName = activeUser.name || 'Site Coordinator';
  const currentUserRole = activeUser.role || 'Site Coordinator';

  const [activeTab, setActiveTab] = useState('new_request');

  // New Request Form States
  const [projectCode, setProjectCode] = useState('');
  const [projectName, setProjectName] = useState('');
  const [category, setCategory] = useState('GOODS');
  const [siteManagers, setSiteManagers] = useState([]);
  const [projectManagers, setProjectManagers] = useState([]);
  const [dynamicMaterialTypes, setDynamicMaterialTypes] = useState(['Consumable', 'Asset']);
  const [registeredProjects, setRegisteredProjects] = useState([]);
  const [closedProjectCodes, setClosedProjectCodes] = useState([]);
  const [siteManagerId, setSiteManagerId] = useState('');
  const [projectManagerId, setProjectManagerId] = useState('');
  const [items, setItems] = useState([
    { product_description: '', make_brand: '', quantity: 1, purpose: '', item_type: 'Consumable' }
  ]);

  // Feature 1: Direct Quotation Submission States (Inline + Pipeline Modal)
  const [attachQuotesInline, setAttachQuotesInline] = useState(false);
  const [inlineQuotes, setInlineQuotes] = useState([createEmptyQuoteRow()]);
  const [quoteModalTicket, setQuoteModalTicket] = useState(null);
  const [modalQuotes, setModalQuotes] = useState([createEmptyQuoteRow()]);

  // Employee & Vendor Site Expense Claim States (Routed via PM)
  const [expenseType, setExpenseType] = useState('Employee');
  const [expenseProjectCode, setExpenseProjectCode] = useState('');
  const [expenseProjectName, setExpenseProjectName] = useState('');
  const [expensePmId, setExpensePmId] = useState('');
  const [claimEmpCode, setClaimEmpCode] = useState('');
  const [claimEmpName, setClaimEmpName] = useState('');
  const [vendorName, setVendorName] = useState('');
  const [vendorInvoiceNo, setVendorInvoiceNo] = useState('');
  const [claimCategory, setClaimCategory] = useState('Daily Allowance');
  const [claimAmount, setClaimAmount] = useState('');
  const [claimRemarks, setClaimRemarks] = useState('');
  const [claimIsBillable, setClaimIsBillable] = useState(false);
  const [claimFile, setClaimFile] = useState(null);

  const [loading, setLoading] = useState(false);
  const [alert, setAlert] = useState(null);

  // History & Negotiation States
  const [history, setHistory] = useState([]);
  const [proposals, setProposals] = useState([]);
  const [selectedProposal, setSelectedProposal] = useState(null);
  const [proposalItems, setProposalItems] = useState([]);
  const [historyLogs, setHistoryLogs] = useState([]);
  const [coordinatorRemarks, setCoordinatorRemarks] = useState('');

  // GRN States
  const [grnModalTicket, setGrnModalTicket] = useState(null);
  const [receiptType, setReceiptType] = useState('CLEAN');
  const [discrepancyCategory, setDiscrepancyCategory] = useState('Damaged Goods');
  const [grnFile, setGrnFile] = useState(null);
  const [grnRemarks, setGrnRemarks] = useState('');
  const [extraKm, setExtraKm] = useState('');
  const [extraKmRate, setExtraKmRate] = useState('');
  const [extraFuelCharges, setExtraFuelCharges] = useState('');

  const fetchInitialData = useCallback(async () => {
    try {
      const [smRes, pmRes, matRes, projRes] = await Promise.all([
        axios.get(`${API_BASE_URL}/users/by-role?role=Site Manager`),
        axios.get(`${API_BASE_URL}/users/by-role?role=Project Manager`),
        axios.get(`${API_BASE_URL}/system/material-types`),
        axios.get(`${API_BASE_URL}/projects`, { params: { include_closed: true } })
      ]);
      setSiteManagers(smRes.data || []);
      setProjectManagers(pmRes.data || []);
      if (matRes.data && matRes.data.length > 0) {
        setDynamicMaterialTypes(matRes.data);
      }
      if (Array.isArray(projRes.data)) {
        const activeOnly = projRes.data.filter(p => !p.is_closed && p.closure_status !== 'PROJECT CLOSED');
        const closedCodes = projRes.data
          .filter(p => p.is_closed || p.closure_status === 'PROJECT CLOSED')
          .map(p => (p.project_code || '').trim().toUpperCase());
        setRegisteredProjects(activeOnly);
        setClosedProjectCodes(closedCodes);
      }
    } catch (err) {
      console.error("Failed to load initial data", err);
    }
  }, []);

  useEffect(() => {
    fetchInitialData();
  }, [fetchInitialData]);

  // Feature 2: Helper to match projects belonging to a selected Project Manager
  const getProjectPmIds = (proj) => {
    const ids = new Set();
    if (proj.default_pm_id) ids.add(String(proj.default_pm_id));
    if (proj.pm_id) ids.add(String(proj.pm_id));
    if (proj.assigned_project_manager_id) ids.add(String(proj.assigned_project_manager_id));
    if (Array.isArray(proj.pm_ids)) proj.pm_ids.forEach(id => ids.add(String(id)));
    return ids;
  };

  const filteredProjectsForRequest = useMemo(() => {
    if (!projectManagerId) return registeredProjects;
    const selectedPm = projectManagers.find(pm => String(pm.id) === String(projectManagerId));
    const matches = registeredProjects.filter(p => {
      const pmIds = getProjectPmIds(p);
      if (pmIds.has(String(projectManagerId))) return true;
      if (selectedPm && p.pm_name && p.pm_name.toLowerCase() === selectedPm.name?.toLowerCase()) return true;
      if (selectedPm && p.project_manager_name && p.project_manager_name.toLowerCase() === selectedPm.name?.toLowerCase()) return true;
      return false;
    });
    return matches;
  }, [registeredProjects, projectManagerId, projectManagers]);

  const filteredProjectsForExpense = useMemo(() => {
    if (!expensePmId) return registeredProjects;
    const selectedPm = projectManagers.find(pm => String(pm.id) === String(expensePmId));
    const matches = registeredProjects.filter(p => {
      const pmIds = getProjectPmIds(p);
      if (pmIds.has(String(expensePmId))) return true;
      if (selectedPm && p.pm_name && p.pm_name.toLowerCase() === selectedPm.name?.toLowerCase()) return true;
      if (selectedPm && p.project_manager_name && p.project_manager_name.toLowerCase() === selectedPm.name?.toLowerCase()) return true;
      return false;
    });
    return matches;
  }, [registeredProjects, expensePmId, projectManagers]);

  const fetchProposals = useCallback(async () => {
    if (!currentUserId) return;
    setLoading(true);
    try {
      const response = await axios.get(`${API_BASE_URL}/requisitions/pending-handshake/${currentUserId}`);
      setProposals(response.data);
    } catch (err) {
      console.error("Error fetching proposals", err);
    } finally {
      setLoading(false);
    }
  }, [currentUserId]);

  const fetchPipelineHistory = useCallback(async () => {
    if (!currentUserId) return;
    setLoading(true);
    try {
      const response = await axios.get(`${API_BASE_URL}/requisitions/coordinator-history/${currentUserId}`);
      setHistory(response.data);
    } catch (err) {
      console.error("Error loading history", err);
    } finally {
      setLoading(false);
    }
  }, [currentUserId]);

  useEffect(() => {
    let isMounted = true;
    if (activeTab === 'proposals') setTimeout(() => { if (isMounted) fetchProposals(); }, 0);
    return () => { isMounted = false; };
  }, [activeTab, fetchProposals]);

  useEffect(() => {
    let isMounted = true;
    if (activeTab === 'history') setTimeout(() => { if (isMounted) fetchPipelineHistory(); }, 0);
    return () => { isMounted = false; };
  }, [activeTab, fetchPipelineHistory]);

  const isCodeClosed = (codeStr) => {
    if (!codeStr) return false;
    return closedProjectCodes.includes(codeStr.trim().toUpperCase());
  };

  // Feature 3: Bulk Items Excel / CSV Template Download & Parser
  const handleDownloadBulkTemplate = () => {
    const csvHeader = "Requirement Description,Specification/Brand,Quantity,Material Type,Technical Justification\n";
    const sampleRows = [
      '"Industrial Safety Helmets","Karam PN521","25","Consumable","Site crew PPE requirement"',
      '"Heavy Duty Angle Grinder 850W","Bosch GWS 800","4","Asset","Fabrication bay grinding work"'
    ].join("\n");
    const blob = new Blob([csvHeader + sampleRows], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', 'Aarvi_Bulk_Material_Template.csv');
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const parseCsvText = (text) => {
    const lines = text.split(/\r?\n/).filter(line => line.trim() !== '');
    if (lines.length < 2) return [];
    const parseLine = (line) => {
      const result = [];
      let cur = '';
      let inQuotes = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') {
          if (inQuotes && line[i + 1] === '"') {
            cur += '"';
            i++;
          } else {
            inQuotes = !inQuotes;
          }
        } else if (ch === ',' && !inQuotes) {
          result.push(cur.trim());
          cur = '';
        } else {
          cur += ch;
        }
      }
      result.push(cur.trim());
      return result;
    };

    const headers = parseLine(lines[0]).map(h => h.toLowerCase());
    return lines.slice(1).map(line => {
      const cols = parseLine(line);
      const rowObj = {};
      headers.forEach((h, idx) => { rowObj[h] = cols[idx] || ''; });
      return rowObj;
    });
  };

  const mapRawRowsToItems = (rawRows) => {
    const mapped = [];
    rawRows.forEach(row => {
      const norm = {};
      Object.keys(row || {}).forEach(k => {
        norm[String(k).trim().toLowerCase()] = row[k];
      });
      const desc =
        norm['requirement description'] ||
        norm['product_description'] ||
        norm['description'] ||
        norm['item'] ||
        norm['material'] ||
        norm['item description'] ||
        '';
      if (!String(desc).trim()) return;

      const brand =
        norm['specification/brand'] ||
        norm['make_brand'] ||
        norm['brand'] ||
        norm['specification'] ||
        norm['make'] ||
        '';
      const qtyRaw = norm['quantity'] || norm['qty'] || 1;
      const matType =
        norm['material type'] ||
        norm['item_type'] ||
        norm['type'] ||
        'Consumable';
      const purpose =
        norm['technical justification'] ||
        norm['technical justification (optional)'] ||
        norm['purpose'] ||
        norm['remarks'] ||
        norm['justification'] ||
        '';

      mapped.push({
        product_description: String(desc).trim(),
        make_brand: String(brand).trim(),
        quantity: Math.max(1, parseInt(qtyRaw, 10) || 1),
        item_type: String(matType).trim() || 'Consumable',
        purpose: String(purpose).trim()
      });
    });
    return mapped;
  };

 

  const handleBulkFileUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setAlert(null);

    try {
      const ext = file.name.split('.').pop().toLowerCase();
      let parsedItems = [];

      if (ext === 'csv') {
        const text = await file.text();
        const rawRows = parseCsvText(text);
        parsedItems = mapRawRowsToItems(rawRows);
      } else if (ext === 'xlsx' || ext === 'xls') {
        const buffer = await file.arrayBuffer();
        const workbook = XLSX.read(buffer, { type: 'array' });
        const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
        const rawRows = XLSX.utils.sheet_to_json(firstSheet, { defval: '' });
        parsedItems = mapRawRowsToItems(rawRows);
      } else {
        setAlert({ type: 'error', message: 'Please upload a valid .xlsx, .xls, or .csv file.' });
        e.target.value = '';
        return;
      }

      if (parsedItems.length === 0) {
        setAlert({
          type: 'error',
          message: 'No valid rows found. Make sure your file has a "Requirement Description" (or "Description") column.'
        });
      } else {
        setItems(prev => {
          const hasOnlyBlankFirstRow =
            prev.length === 1 && !prev[0].product_description.trim() && !prev[0].make_brand.trim();
          return hasOnlyBlankFirstRow ? parsedItems : [...prev, ...parsedItems];
        });
        setAlert({
          type: 'success',
          message: `Imported ${parsedItems.length} item(s) from "${file.name}". Review the rows below before submitting.`
        });
      }
    } catch (err) {
      setAlert({ type: 'error', message: err.message || 'Failed to parse bulk Excel/CSV file.' });
    } finally {
      e.target.value = '';
    }
  };

  // Feature 1: Upload Quotation File to Cloud & Manage Quote Rows
  const handleQuoteFieldChange = (mode, index, field, value) => {
    const updater = mode === 'inline' ? setInlineQuotes : setModalQuotes;
    updater(prev => {
      const copy = [...prev];
      copy[index] = { ...copy[index], [field]: value };
      return copy;
    });
  };

  const addQuoteRow = (mode) => {
    const updater = mode === 'inline' ? setInlineQuotes : setModalQuotes;
    updater(prev => [...prev, createEmptyQuoteRow()]);
  };

  const removeQuoteRow = (mode, index) => {
    const updater = mode === 'inline' ? setInlineQuotes : setModalQuotes;
    updater(prev => (prev.length > 1 ? prev.filter((_, i) => i !== index) : prev));
  };

  const handleQuoteFileUpload = async (mode, index, file) => {
    if (!file) return;
    const updater = mode === 'inline' ? setInlineQuotes : setModalQuotes;
    updater(prev => {
      const copy = [...prev];
      copy[index] = { ...copy[index], uploading: true, file_name: file.name };
      return copy;
    });

    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await axios.post(`${API_BASE_URL}/upload-quote`, formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });
      const uploadedUrl = res.data?.url || res.data?.document_url || res.data?.secure_url || '';
      updater(prev => {
        const copy = [...prev];
        copy[index] = { ...copy[index], document_url: uploadedUrl, uploading: false };
        return copy;
      });
    } catch (err) {
      updater(prev => {
        const copy = [...prev];
        copy[index] = { ...copy[index], uploading: false, file_name: '' };
        return copy;
      });
      setAlert({ type: 'error', message: err.response?.data?.detail || 'Failed to upload quotation document.' });
    }
  };

  const validateAndFormatQuotes = (quoteList) => {
    const valid = quoteList.filter(q => q.vendor_name.trim() && parseFloat(q.total_price) > 0);
    if (valid.length === 0) {
      throw new Error('Please enter at least one Vendor Name and Total Quoted Price (₹).');
    }
    const stillUploading = quoteList.some(q => q.uploading);
    if (stillUploading) {
      throw new Error('Please wait for the quotation file upload to finish.');
    }
    const missingDoc = valid.some(q => !q.document_url);
    if (missingDoc) {
      throw new Error('Please attach the vendor quotation PDF/Image for each quoted vendor.');
    }
    return valid.map(q => ({
      vendor_name: q.vendor_name.trim(),
      total_price: parseFloat(q.total_price),
      unit_price: parseFloat(q.unit_price) || parseFloat(q.total_price),
      delivery_timeline: q.delivery_timeline.trim() || 'Standard Delivery',
      payment_terms: q.payment_terms.trim() || '100% Against Delivery / Invoice',
      advance_percentage: parseFloat(q.advance_percentage) || 0,
      balance_due_days: parseInt(q.balance_due_days, 10) || 0,
      document_url: q.document_url
    }));
  };

  const handleModalQuoteSubmit = async () => {
    if (!quoteModalTicket) return;
    setAlert(null);
    let formattedQuotes = [];
    try {
      formattedQuotes = validateAndFormatQuotes(modalQuotes);
    } catch (validationErr) {
      setAlert({ type: 'error', message: validationErr.message });
      return;
    }

    setLoading(true);
    try {
      await axios.post(`${API_BASE_URL}/requisitions/${quoteModalTicket.ticket_number}/quotations`, {
        quotations: formattedQuotes,
        submitted_by_name: currentUserName,
        submitted_by_role: currentUserRole
      });
      setAlert({
        type: 'success',
        message: `Quotation(s) submitted for ${quoteModalTicket.ticket_number} and routed directly for Management Approval!`
      });
      setQuoteModalTicket(null);
      setModalQuotes([createEmptyQuoteRow()]);
      fetchPipelineHistory();
    } catch (err) {
      setAlert({ type: 'error', message: err.response?.data?.detail || 'Failed to submit vendor quotations.' });
    } finally {
      setLoading(false);
    }
  };

  const openProposal = async (ticket) => {
    setSelectedProposal(ticket);
    setCoordinatorRemarks('');
    setAlert(null);
    try {
      const itemRes = await axios.get(`${API_BASE_URL}/requisitions/${ticket.ticket_number}/items`);
      setProposalItems(itemRes.data);
      const histRes = await axios.get(`${API_BASE_URL}/requisitions/${ticket.ticket_number}/history`);
      setHistoryLogs(histRes.data);
    } catch (err) {
      console.error(err);
    }
  };

  const handleProposalCellChange = (index, field, value) => {
    const updated = [...proposalItems];
    updated[index][field] = value;
    setProposalItems(updated);
  };

  const addProposalRow = () =>
    setProposalItems([
      ...proposalItems,
      { item_index: proposalItems.length + 1, product_description: '', make_brand: '', quantity: 1, purpose: '', item_type: 'Consumable' }
    ]);

  const removeProposalRow = (index) =>
    setProposalItems(
      proposalItems.filter((_, i) => i !== index).map((item, idx) => ({ ...item, item_index: idx + 1 }))
    );

  const handleCounterPush = async () => {
    if (!coordinatorRemarks) return setAlert({ type: 'error', message: "Provide notes before sending counter-edits." });
    setLoading(true);
    try {
      await axios.put(`${API_BASE_URL}/requisitions/${selectedProposal.ticket_number}/propose-edits`, {
        user_name: currentUserName, user_role: currentUserRole, remarks: coordinatorRemarks, items: proposalItems
      });
      setAlert({ type: 'success', message: "Counter-edits dispatched. Returned to Manager's inbox." });
      setSelectedProposal(null);
      fetchProposals();
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const handleFinalSignOff = async () => {
    setLoading(true);
    try {
      const res = await axios.put(`${API_BASE_URL}/requisitions/${selectedProposal.ticket_number}/approve`, {
        user_name: currentUserName, user_role: currentUserRole, items: proposalItems
      });
      setAlert({
        type: 'success',
        message: res.data.status === "Pending Sourcing" ? "Dual-Agreement Locked! Dispatched to Procurement." : "Signature applied successfully!"
      });
      setSelectedProposal(null);
      fetchProposals();
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const addRow = () =>
    setItems([...items, { product_description: '', make_brand: '', quantity: 1, purpose: '', item_type: 'Consumable' }]);
  const removeRow = (index) => items.length > 1 && setItems(items.filter((_, i) => i !== index));
  const handleItemChange = (index, field, value) => {
    const newItems = [...items];
    newItems[index][field] = value;
    setItems(newItems);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!projectManagerId) return setAlert({ type: 'error', message: 'You must assign a Project Manager.' });
    if (!projectCode || !projectName) return setAlert({ type: 'error', message: 'Valid Project Code and Name are required.' });
    if (isCodeClosed(projectCode)) {
      return setAlert({
        type: 'error',
        message: `Project ${projectCode.trim().toUpperCase()} is officially CLOSED & LOCKED. New material or lease requests are permanently disabled.`
      });
    }

    let formattedQuotes = [];
    if (attachQuotesInline) {
      try {
        formattedQuotes = validateAndFormatQuotes(inlineQuotes);
      } catch (validationErr) {
        return setAlert({ type: 'error', message: validationErr.message });
      }
    }

    setLoading(true);
    setAlert(null);
    try {
      const response = await axios.post(`${API_BASE_URL}/requisitions`, {
        project_code: projectCode.trim(),
        project_name: projectName.trim(),
        coordinator_id: currentUserId,
        category: category,
        // If Site Coordinator already attaches vendor quotation(s), bypass site vetting handshake directly to quote approval
        is_direct_purchase: attachQuotesInline ? true : false,
        assigned_site_manager_id: attachQuotesInline ? null : (siteManagerId ? siteManagerId : null),
        assigned_project_manager_id: projectManagerId ? projectManagerId : null,
        items: items.map(item => ({ ...item, quantity: parseInt(item.quantity, 10) || 1 }))
      });

      const createdTicketNo = response.data.ticket_number;

      if (attachQuotesInline && formattedQuotes.length > 0) {
        await axios.post(`${API_BASE_URL}/requisitions/${createdTicketNo}/quotations`, {
          quotations: formattedQuotes,
          submitted_by_name: currentUserName,
          submitted_by_role: currentUserRole
        });
        setAlert({
          type: 'success',
          message: `Ticket ${createdTicketNo} raised with ${formattedQuotes.length} vendor quotation(s) and routed directly to Management Approval!`
        });
      } else {
        setAlert({ type: 'success', message: `Ticket ${createdTicketNo} launched into routing matrix.` });
      }

      setProjectCode('');
      setProjectName('');
      setCategory('GOODS');
      setSiteManagerId('');
      setProjectManagerId('');
      setItems([{ product_description: '', make_brand: '', quantity: 1, purpose: '', item_type: 'Consumable' }]);
      setAttachQuotesInline(false);
      setInlineQuotes([createEmptyQuoteRow()]);
      fetchInitialData();
    } catch (error) {
      setAlert({ type: 'error', message: error.response?.data?.detail || 'Failed to submit requisition.' });
    } finally {
      setLoading(false);
    }
  };

  // SUBMIT EMPLOYEE OR VENDOR SITE EXPENSE CLAIM (ROUTED TO PROJECT MANAGER FIRST)
  const handleExpenseSubmit = async (e) => {
    e.preventDefault();
    if (!expenseProjectCode || !expenseProjectName || !expensePmId || !claimAmount || !claimFile) {
      return setAlert({ type: 'error', message: 'Project Code, Project Name, Project Manager, Amount, and Receipt File are required.' });
    }
    if (isCodeClosed(expenseProjectCode)) {
      return setAlert({
        type: 'error',
        message: `Project ${expenseProjectCode.trim().toUpperCase()} is officially CLOSED & LOCKED. New expense claims are permanently disabled.`
      });
    }
    if (expenseType === 'Employee' && (!claimEmpCode || !claimEmpName)) {
      return setAlert({ type: 'error', message: 'Employee Code and Employee Name are required for Employee Expenses.' });
    }
    if (expenseType === 'Vendor' && (!vendorName || !vendorInvoiceNo)) {
      return setAlert({ type: 'error', message: 'Vendor Name and Vendor Bill/Invoice Number are required for Vendor Expenses.' });
    }
    setLoading(true);
    setAlert(null);

    const selectedPmObj = projectManagers.find(pm => String(pm.id) === String(expensePmId));
    const formData = new FormData();
    formData.append('expense_type', expenseType);
    formData.append('project_code', expenseProjectCode.trim());
    formData.append('project_name', expenseProjectName.trim());
    formData.append('assigned_pm_id', expensePmId);
    formData.append('project_manager_name', selectedPmObj ? selectedPmObj.name : '');
    formData.append('submitted_by_id', currentUserId || '');
    formData.append('submitted_by_name', currentUserName || 'Site Coordinator');
    if (expenseType === 'Vendor') {
      formData.append('vendor_name', vendorName);
      formData.append('vendor_invoice_no', vendorInvoiceNo);
      formData.append('emp_code', `VND-${vendorInvoiceNo}`);
      formData.append('emp_name', vendorName);
    } else {
      formData.append('emp_code', claimEmpCode);
      formData.append('emp_name', claimEmpName);
      formData.append('vendor_name', '');
      formData.append('vendor_invoice_no', '');
    }
    formData.append('expense_category', claimCategory);
    formData.append('total_amount', parseFloat(claimAmount));
    formData.append('remarks', claimRemarks || '');
    formData.append('is_billable_to_client', claimIsBillable);
    formData.append('file', claimFile);
    try {
      const response = await axios.post(`${API_BASE_URL}/expenses/submit`, formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });

      setAlert({
        type: 'success',
        message: `${expenseType} Expense ${response.data.claim_number} submitted for Project Manager approval!`
      });

      setExpenseProjectCode('');
      setExpenseProjectName('');
      setExpensePmId('');
      setClaimEmpCode('');
      setClaimEmpName('');
      setVendorName('');
      setVendorInvoiceNo('');
      setClaimCategory(expenseType === 'Vendor' ? 'Vendor Spot Bill' : 'Daily Allowance');
      setClaimAmount('');
      setClaimRemarks('');
      setClaimIsBillable(false);
      setClaimFile(null);

      const fileInputEl = document.getElementById('expenseFileInput');
      if (fileInputEl) fileInputEl.value = '';
      fetchInitialData();
    } catch (error) {
      setAlert({ type: 'error', message: error.response?.data?.detail || 'Failed to submit expense claim.' });
    } finally {
      setLoading(false);
    }
  };

  const closeGrnModal = () => {
    setGrnModalTicket(null);
    setGrnFile(null);
    setGrnRemarks('');
    setReceiptType('CLEAN');
    setExtraKm('');
    setExtraKmRate('');
    setExtraFuelCharges('');
  };

  const submitGrn = async () => {
    if (receiptType === 'DISCREPANCY' && !grnRemarks.trim()) {
      setAlert({ type: 'error', message: "Please describe the defect/issue in the remarks box before raising a ticket." });
      return;
    }

    setLoading(true);
    const formData = new FormData();
    formData.append('receipt_type', receiptType);
    formData.append('discrepancy_category', discrepancyCategory);

    let combinedRemarks = grnRemarks;
    if (extraKm || extraFuelCharges) {
      combinedRemarks += ` | [Extra Usage Logged] KM Driven: ${extraKm || 0} @ ₹${extraKmRate || 0}/km, Extra Fuel/Utility: ₹${extraFuelCharges || 0}`;
    }

    formData.append('remarks', combinedRemarks);
    formData.append('user_name', currentUserName);
    formData.append('extra_km', extraKm || 0);
    formData.append('extra_km_rate', extraKmRate || 0);
    formData.append('extra_fuel_charges', extraFuelCharges || 0);
    if (grnFile) formData.append('file', grnFile);

    try {
      await axios.put(`${API_BASE_URL}/requisitions/${grnModalTicket.ticket_number}/grn`, formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });
      const successMsg =
        receiptType === 'CLEAN'
          ? `GRN / Monthly Log processed successfully for ${grnModalTicket.ticket_number}.`
          : receiptType === 'PARTIAL'
          ? `Partial Delivery recorded for ${grnModalTicket.ticket_number}. Ticket remains active.`
          : `CRITICAL ALERT: Discrepancy ticket raised for ${grnModalTicket.ticket_number}. Routed to Sourcing Team.`;

      setAlert({ type: receiptType === 'DISCREPANCY' ? 'error' : 'success', message: successMsg });
      closeGrnModal();
      fetchPipelineHistory();
    } catch (err) {
      setAlert({ type: 'error', message: 'Failed to submit GRN/Discrepancy report.' });
    } finally {
      setLoading(false);
    }
  };

  const getStepStatus = (currentStatus, stepIndex) => {
    const statusMap = {
      'Vetting Active': 1, 'Awaiting Coordinator Sign-Off': 1, 'Approved by Manager': 1, 'Approved by Coordinator': 1, 'Pending PM Vetting': 1,
      'Pending Sourcing': 2,
      'Pending Purchase Approval': 3, 'Pending Project Manager': 3, 'Pending Director': 3, 'Query Raised': 3,
      'Awaiting Digital Signature': 4, 'Approved': 4, 'PI Pending PM Approval': 4, 'PI Approved - Sent to Accounts': 4,
      'Balance Pending PM Approval': 4, 'Balance Approved - Sent to Accounts': 4,
      'Partially Disbursed': 5, 'Dispatched': 5, 'Partially Delivered': 5, 'Material Discrepancy Raised': 5,
      'Delivered - GRN Logged': 6, 'Closed / Completed': 6, 'Contract Terminated & Closed': 6
    };
    const currentStep = statusMap[currentStatus] || 1;
    if (currentStep > stepIndex) return 'completed';
    if (currentStep === stepIndex) return 'active';
    return 'upcoming';
  };

  // Reusable Quotation Rows Editor (Used both Inline & in Pipeline Modal)
  const renderQuotationRowsEditor = (mode, quoteList) => (
    <div className="space-y-3">
      {quoteList.map((q, idx) => (
        <div key={idx} className="p-3.5 bg-white rounded-xl border border-slate-200 shadow-2xs space-y-3">
          <div className="flex items-center justify-between border-b border-slate-100 pb-2">
            <span className="text-[11px] font-black text-[#2c2a57] uppercase tracking-wider">
              Vendor Quotation #{idx + 1}
            </span>
            {quoteList.length > 1 && (
              <button
                type="button"
                onClick={() => removeQuoteRow(mode, idx)}
                className="text-slate-400 hover:text-rose-600 text-xs font-bold flex items-center gap-1"
              >
                <Trash2 size={13} /> Remove
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
            <Input
              label="Vendor Name *"
              value={q.vendor_name}
              onChange={e => handleQuoteFieldChange(mode, idx, 'vendor_name', e.target.value)}
              placeholder="e.g. Shree Industrial Suppliers"
            />
            <Input
              label="Total Quoted Amount (₹) *"
              type="number"
              value={q.total_price}
              onChange={e => handleQuoteFieldChange(mode, idx, 'total_price', e.target.value)}
              placeholder="e.g. 48500"
            />
            <Input
              label="Highest Unit Price (₹) (Optional)"
              type="number"
              value={q.unit_price}
              onChange={e => handleQuoteFieldChange(mode, idx, 'unit_price', e.target.value)}
              placeholder="For >2.5L Director rule"
            />
            <Input
              label="Delivery Timeline"
              value={q.delivery_timeline}
              onChange={e => handleQuoteFieldChange(mode, idx, 'delivery_timeline', e.target.value)}
              placeholder="e.g. 5-7 Working Days"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
            <Input
              label="Payment Terms"
              value={q.payment_terms}
              onChange={e => handleQuoteFieldChange(mode, idx, 'payment_terms', e.target.value)}
              placeholder="e.g. 50% Advance, 50% in 30 Days"
            />
            <div className="grid grid-cols-2 gap-2">
              <Input
                label="Advance %"
                type="number"
                value={q.advance_percentage}
                onChange={e => handleQuoteFieldChange(mode, idx, 'advance_percentage', e.target.value)}
                placeholder="0"
              />
              <Input
                label="Balance Days"
                type="number"
                value={q.balance_due_days}
                onChange={e => handleQuoteFieldChange(mode, idx, 'balance_due_days', e.target.value)}
                placeholder="0"
              />
            </div>

            <div className="flex flex-col space-y-1">
              <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                Quotation PDF / Image *
              </label>
              <input
                type="file"
                accept=".pdf,.png,.jpg,.jpeg"
                onChange={e => handleQuoteFileUpload(mode, idx, e.target.files[0])}
                className="w-full text-[11px] bg-slate-50 border border-slate-200 rounded-lg p-1.5 file:mr-2 file:py-1 file:px-2.5 file:rounded-md file:border-0 file:text-[10px] file:font-bold file:uppercase file:bg-indigo-50 file:text-indigo-700 hover:file:bg-indigo-100 cursor-pointer"
              />
              {q.uploading && (
                <span className="text-[10px] font-bold text-amber-600">Uploading quotation to cloud...</span>
              )}
              {!q.uploading && q.document_url && (
                <a
                  href={q.document_url}
                  target="_blank"
                  rel="noreferrer"
                  className="text-[10px] font-bold text-emerald-600 flex items-center gap-1 hover:underline"
                >
                  <CheckCircle2 size={11} /> Uploaded ({q.file_name || 'View File'}) <ExternalLink size={10} />
                </a>
              )}
            </div>
          </div>
        </div>
      ))}

      <button
        type="button"
        onClick={() => addQuoteRow(mode)}
        className="text-xs font-bold text-indigo-700 hover:text-indigo-900 flex items-center gap-1.5 pt-1"
      >
        <Plus size={14} /> Add Another Comparative Vendor Quote
      </button>
    </div>
  );

  return (
    <div className="space-y-6 relative pb-10 sm:px-2 md:px-4">
      <datalist id="dynamic-material-types">
        {dynamicMaterialTypes.map((type, idx) => <option key={idx} value={type} />)}
      </datalist>

      {/* Feature 2: PM-Filtered Active Project Datalists */}
      <datalist id="registered-projects-list-request">
        {(filteredProjectsForRequest.length > 0 ? filteredProjectsForRequest : registeredProjects).map((p, idx) => (
          <option key={idx} value={p.project_code}>{p.project_name}</option>
        ))}
      </datalist>

      <datalist id="registered-projects-list-expense">
        {(filteredProjectsForExpense.length > 0 ? filteredProjectsForExpense : registeredProjects).map((p, idx) => (
          <option key={idx} value={p.project_code}>{p.project_name}</option>
        ))}
      </datalist>

      <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center border-b border-slate-200 pb-5 gap-4">
        <div>
          <h1 className="text-xl md:text-2xl font-extrabold text-[#2c2a57] tracking-tight">Site Coordinator Workspace</h1>
          <p className="text-xs md:text-sm text-slate-500 font-medium">
            Raise requests, bulk-import Excel items, attach branch quotations, and submit site claims.
          </p>
        </div>
        <div className="w-full lg:w-auto overflow-x-auto pb-1 lg:pb-0">
          <div className="flex gap-1.5 bg-slate-100 p-1.5 rounded-xl border border-slate-200 w-max min-w-full">
            <Button variant={activeTab === 'new_request' ? 'primary' : 'ghost'} onClick={() => setActiveTab('new_request')} className="text-[11px] md:text-xs py-2 px-3 whitespace-nowrap flex-1">
              New Material Request
            </Button>
            <Button variant={activeTab === 'expense_claim' ? 'primary' : 'ghost'} onClick={() => setActiveTab('expense_claim')} className="text-[11px] md:text-xs py-2 px-3 whitespace-nowrap flex-1 border border-transparent">
              <FileOutput size={14} className="mr-1.5 hidden sm:inline" /> Submit Expense Claim
            </Button>
            <Button variant={activeTab === 'proposals' ? 'primary' : 'ghost'} onClick={() => setActiveTab('proposals')} className="text-[11px] md:text-xs py-2 px-3 whitespace-nowrap flex-1">
              Needs Review ({proposals.length})
            </Button>
            <Button variant={activeTab === 'history' ? 'primary' : 'ghost'} onClick={() => setActiveTab('history')} className="text-[11px] md:text-xs py-2 px-3 whitespace-nowrap flex-1">
              Pipeline Tracker
            </Button>
          </div>
        </div>
      </div>

      {alert && (
        <div className={`p-4 rounded-xl flex items-center space-x-3 border shadow-sm ${alert.type === 'success' ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-rose-50 border-rose-200 text-rose-800'}`}>
          {alert.type === 'success' ? <CheckCircle2 size={18} className="flex-shrink-0" /> : <AlertTriangle size={18} className="flex-shrink-0" />}
          <span className="font-semibold text-xs md:text-sm">{alert.message}</span>
        </div>
      )}

      {/* VIEW A: NEW MATERIAL REQUEST FORM */}
      {activeTab === 'new_request' && (
        <form onSubmit={handleSubmit} className="space-y-6 max-w-6xl animate-in fade-in duration-300">
          <Card className="p-4 md:p-5 space-y-4">
            {/* Feature 2: Select PM first -> dynamically filter Project Code dropdown */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="flex flex-col space-y-1.5">
                <label className="text-[10px] md:text-[11px] font-bold text-rose-700 uppercase tracking-wider">
                  Project Manager *
                </label>
                <select
                  required
                  value={projectManagerId}
                  onChange={e => {
                    const newPmId = e.target.value;
                    setProjectManagerId(newPmId);
                  }}
                  className="w-full bg-rose-50/30 border border-rose-200 rounded-xl px-4 py-2.5 text-xs md:text-sm font-semibold text-slate-700 focus:bg-white focus:border-rose-400 outline-none transition-all"
                >
                  <option value="">-- Select Project Manager --</option>
                  {projectManagers.map(pm => (
                    <option key={pm.id} value={pm.id}>{pm.name} ({pm.empcode})</option>
                  ))}
                </select>
              </div>

              <div className="flex flex-col space-y-1">
                <div className="flex items-center justify-between">
                  <label className="text-[10px] md:text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                    Project Code *
                  </label>
                  {projectManagerId && (
                    <span className="text-[10px] font-bold text-indigo-600">
                      {filteredProjectsForRequest.length} PM project(s)
                    </span>
                  )}
                </div>

                {/* Quick PM Project Selector + Free-Type Input for New Project Codes */}
                {projectManagerId && filteredProjectsForRequest.length > 0 && (
                  <select
                    value={filteredProjectsForRequest.some(p => p.project_code === projectCode) ? projectCode : ''}
                    onChange={e => {
                      const code = e.target.value;
                      if (!code) return;
                      setProjectCode(code);
                      const match = registeredProjects.find(p => p.project_code === code);
                      if (match) setProjectName(match.project_name);
                    }}
                    className="w-full bg-indigo-50/50 border border-indigo-200 rounded-xl px-3 py-2 text-xs font-bold text-[#2c2a57] outline-none mb-1.5"
                  >
                    <option value="">-- Select from Assigned PM's Projects --</option>
                    {filteredProjectsForRequest.map((p, idx) => (
                      <option key={idx} value={p.project_code}>
                        {p.project_code} — {p.project_name}
                      </option>
                    ))}
                  </select>
                )}

                <input
                  list="registered-projects-list-request"
                  required
                  value={projectCode}
                  onChange={e => {
                    const val = e.target.value;
                    setProjectCode(val);
                    const match = registeredProjects.find(p => p.project_code?.toLowerCase() === val.trim().toLowerCase());
                    if (match) {
                      setProjectName(match.project_name);
                      const pmIds = getProjectPmIds(match);
                      if (!projectManagerId && pmIds.size > 0) {
                        setProjectManagerId([...pmIds][0]);
                      }
                    }
                  }}
                  placeholder={projectManagerId ? "Select above or type new Project Code..." : "Type or select Active Project Code..."}
                  className={`w-full bg-slate-50 border rounded-xl px-4 py-2.5 text-xs md:text-sm font-semibold text-[#2c2a57] outline-none focus:bg-white transition-all ${
                    isCodeClosed(projectCode) ? 'border-rose-500 bg-rose-50 text-rose-800' : 'border-slate-200 focus:border-[#2c2a57]'
                  }`}
                />
                {isCodeClosed(projectCode) && (
                  <span className="text-[11px] font-bold text-rose-600 flex items-center gap-1 pt-1">
                    <Lock size={12} /> This project is CLOSED & LOCKED. New requests are disabled.
                  </span>
                )}
              </div>

              <Input
                label="Project Name *"
                required
                value={projectName}
                onChange={e => setProjectName(e.target.value)}
                placeholder="e.g. Jamnagar Plant Block C"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 border-t border-slate-100 pt-4">
              <div className="flex flex-col space-y-1.5">
                <label className="text-[10px] md:text-[11px] font-bold text-slate-500 uppercase tracking-wider">Procurement Category</label>
                <select value={category} onChange={e => setCategory(e.target.value)} className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 text-xs md:text-sm font-semibold text-[#2c2a57] focus:bg-white focus:border-[#2c2a57] outline-none transition-all">
                  <option value="GOODS">Standard Goods & Materials</option>
                  <option value="VEHICLE">Vehicle & Transport Rental</option>
                  <option value="ACCOMMODATION">Guest House & Accommodation</option>
                  <option value="FOOD">Food & Canteen Services</option>
                  <option value="SUBSCRIPTION">Software / IT Subscriptions</option>
                </select>
              </div>
              <div className="flex flex-col space-y-1.5">
                <label className="text-[10px] md:text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                  Site Manager {attachQuotesInline && <span className="text-indigo-600">(Bypassed when Quote Attached)</span>}
                </label>
                <select
                  value={siteManagerId}
                  disabled={attachQuotesInline}
                  onChange={e => setSiteManagerId(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 text-xs md:text-sm font-semibold text-slate-700 focus:bg-white focus:border-indigo-400 outline-none transition-all disabled:opacity-50"
                >
                  <option value="">-- None (Route Direct to PM) --</option>
                  {siteManagers.map(sm => <option key={sm.id} value={sm.id}>{sm.name} ({sm.empcode})</option>)}
                </select>
              </div>
            </div>
          </Card>

          {/* LINE ITEMS CARD + FEATURE 3: EXCEL / CSV BULK IMPORT */}
          <Card className="overflow-hidden">
            <div className="p-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50">
              <div className="flex items-center space-x-2">
                <FileSpreadsheet className="text-[#0b9c54]" size={18} />
                <div>
                  <h2 className="text-sm font-bold text-[#2c2a57] uppercase tracking-wider">Material Requirements</h2>
                  <p className="text-[10px] text-slate-500 font-medium">Add rows manually or bulk upload via Excel (.xlsx) / CSV</p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleDownloadBulkTemplate}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-[11px] font-bold flex items-center gap-1.5 transition-all shadow-2xs"
                >
                  <Download size={13} className="text-indigo-600" /> Download Template
                </button>

                <label className="px-3 py-1.5 rounded-lg bg-[#2c2a57] hover:bg-slate-800 text-white text-[11px] font-bold flex items-center gap-1.5 cursor-pointer transition-all shadow-2xs">
                  <Upload size={13} className="text-emerald-300" /> Bulk Upload Excel / CSV
                  <input
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    onChange={handleBulkFileUpload}
                    className="hidden"
                  />
                </label>
              </div>
            </div>

            <div className="overflow-x-auto custom-scrollbar">
              <table className="w-full text-left border-collapse min-w-[900px]">
                <thead>
                  <tr className="text-[10px] md:text-xs uppercase tracking-wider text-slate-400 bg-slate-50/50 border-b border-slate-100">
                    <th className="py-3 w-10 text-center font-bold">#</th>
                    <th className="py-3 px-3 font-bold w-[25%]">Requirement Description</th>
                    <th className="py-3 px-3 font-bold w-[20%]">Specification/Brand</th>
                    <th className="py-3 px-3 font-bold text-center w-[12%]">Quantity</th>
                    <th className="py-3 px-3 font-bold w-[18%]">Material Type</th>
                    <th className="py-3 px-3 font-bold w-[20%]">Technical Justification (Optional)</th>
                    <th className="py-3 w-10 text-center"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {items.map((item, index) => (
                    <tr key={index} className="hover:bg-slate-50/40">
                      <td className="py-3 text-center text-xs font-mono font-bold text-slate-400">{index + 1}</td>
                      <td className="py-2 px-2">
                        <input
                          required
                          value={item.product_description}
                          onChange={e => handleItemChange(index, 'product_description', e.target.value)}
                          placeholder="Description..."
                          className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 text-xs md:text-sm text-slate-800 placeholder-slate-400 focus:bg-white focus:border-[#2c2a57] outline-none"
                        />
                      </td>
                      <td className="py-2 px-2">
                        <input
                          value={item.make_brand}
                          onChange={e => handleItemChange(index, 'make_brand', e.target.value)}
                          placeholder="Tata, Finolex..."
                          className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 text-xs md:text-sm text-slate-800 placeholder-slate-400 focus:bg-white focus:border-[#2c2a57] outline-none"
                        />
                      </td>
                      <td className="py-2 px-2">
                        <input
                          type="number"
                          min="1"
                          required
                          value={item.quantity}
                          onChange={e => handleItemChange(index, 'quantity', e.target.value)}
                          className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 text-xs md:text-sm font-bold text-center text-slate-800 focus:bg-white focus:border-[#2c2a57] outline-none"
                        />
                      </td>
                      <td className="py-2 px-2">
                        <input
                          list="dynamic-material-types"
                          value={item.item_type || ''}
                          onChange={e => handleItemChange(index, 'item_type', e.target.value)}
                          placeholder="Select or type..."
                          className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-2 text-xs md:text-sm font-semibold text-slate-700 focus:bg-white focus:border-[#2c2a57] outline-none"
                        />
                      </td>
                      <td className="py-2 px-2">
                        <input
                          value={item.purpose}
                          onChange={e => handleItemChange(index, 'purpose', e.target.value)}
                          placeholder="Site use case..."
                          className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 text-xs md:text-sm text-slate-800 placeholder-slate-400 focus:bg-white focus:border-[#2c2a57] outline-none"
                        />
                      </td>
                      <td className="py-2 text-center">
                        <button
                          type="button"
                          onClick={() => removeRow(index)}
                          disabled={items.length === 1}
                          className="text-slate-400 hover:text-rose-600 disabled:opacity-20 p-2"
                        >
                          <Trash2 size={16} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="p-4 border-t border-slate-100 bg-slate-50 flex justify-between items-center">
              <Button type="button" variant="secondary" onClick={addRow} className="text-xs py-2">
                <Plus size={14} /> <span>Add Row Item</span>
              </Button>
              <span className="text-[11px] font-bold text-slate-500">Total Items: {items.length}</span>
            </div>
          </Card>

          {/* FEATURE 1: OPTIONAL BRANCH VENDOR QUOTATION UPLOAD */}
          <Card className="p-4 md:p-5 border-indigo-200 bg-indigo-50/30 space-y-4">
            <label className="flex items-start sm:items-center justify-between gap-3 cursor-pointer">
              <div className="flex items-start sm:items-center gap-3">
                <input
                  type="checkbox"
                  checked={attachQuotesInline}
                  onChange={e => setAttachQuotesInline(e.target.checked)}
                  className="mt-1 sm:mt-0 w-4 h-4 accent-[#2c2a57] rounded cursor-pointer"
                />
                <div>
                  <span className="text-xs md:text-sm font-extrabold text-[#2c2a57] flex items-center gap-1.5">
                    <Receipt size={15} className="text-indigo-600" />
                    Have Vendor Quotation(s) Ready? (Submit Directly for PM Approval & PO Generation)
                  </span>
                  <p className="text-[10px] md:text-xs text-slate-500 font-medium mt-0.5">
                    Enable this if your branch has already collected local vendor quotation(s). Once approved by PM/Director, Purchase will issue the PO.
                  </p>
                </div>
              </div>
            </label>

            {attachQuotesInline && (
              <div className="pt-2 border-t border-indigo-100">
                {renderQuotationRowsEditor('inline', inlineQuotes)}
              </div>
            )}
          </Card>

          <div className="flex justify-end">
            <Button
              type="submit"
              variant="success"
              disabled={loading || isCodeClosed(projectCode)}
              className="w-full sm:w-auto text-xs py-3 px-8 shadow-md"
            >
              <Send size={14} />
              <span>
                {loading
                  ? "Submitting..."
                  : attachQuotesInline
                  ? "Raise Ticket & Submit Quotation to PM"
                  : "Submit Requisition Matrix"}
              </span>
            </Button>
          </div>
        </form>
      )}

      {/* EMPLOYEE & VENDOR SITE EXPENSE CLAIM FORM */}
      {activeTab === 'expense_claim' && (
        <form onSubmit={handleExpenseSubmit} className="space-y-6 max-w-3xl mx-auto animate-in fade-in duration-300">
          <Card className="overflow-hidden border-indigo-200 shadow-md">
            <div className={`p-5 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-4 transition-colors ${expenseType === 'Vendor' ? 'bg-[#2c2a57]' : 'bg-indigo-600'}`}>
              <div className="flex items-center gap-3">
                <div className="p-2 bg-white/20 rounded-lg">
                  {expenseType === 'Vendor' ? <Building2 size={20} className="text-emerald-300" /> : <FileOutput size={20} className="text-indigo-100" />}
                </div>
                <div>
                  <h2 className="text-lg font-black tracking-wide">
                    {expenseType === 'Vendor' ? 'Submit Site Vendor Expense' : 'Submit Employee Expense Claim'}
                  </h2>
                  <p className="text-white/80 text-xs mt-0.5">
                    Routed to your Project Manager for verification before Accounts payout & client recovery.
                  </p>
                </div>
              </div>
              <div className="flex bg-black/20 p-1 rounded-xl shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setExpenseType('Employee');
                    setClaimCategory('Daily Allowance');
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all ${
                    expenseType === 'Employee' ? 'bg-white text-indigo-700 shadow-sm' : 'text-white/80 hover:text-white'
                  }`}
                >
                  <User size={13} /> Employee Expense
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setExpenseType('Vendor');
                    setClaimCategory('Vendor Spot Bill');
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all ${
                    expenseType === 'Vendor' ? 'bg-emerald-500 text-white shadow-sm' : 'text-white/80 hover:text-white'
                  }`}
                >
                  <Building2 size={13} /> Vendor Expense
                </button>
              </div>
            </div>

            <div className="p-6 space-y-6 bg-white">
              <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 space-y-4">
                <h3 className="text-[10px] font-black uppercase text-slate-400 tracking-widest border-b border-slate-200 pb-2">
                  1. Approving PM, Project & {expenseType === 'Vendor' ? 'Vendor' : 'Employee'} Identification
                </h3>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {/* Feature 2: Select PM first to filter Expense Project Codes */}
                  <div className="flex flex-col space-y-1.5 sm:col-span-2">
                    <label className="text-[10px] md:text-[11px] font-bold text-rose-700 uppercase tracking-wider">
                      Assign Project Manager (Approval Gate) *
                    </label>
                    <select
                      required
                      value={expensePmId}
                      onChange={e => setExpensePmId(e.target.value)}
                      className="w-full bg-rose-50/40 border border-rose-200 rounded-xl px-4 py-2.5 text-xs md:text-sm font-semibold text-slate-800 focus:bg-white focus:border-rose-400 outline-none transition-all"
                    >
                      <option value="">-- Select Approving Project Manager --</option>
                      {projectManagers.map(pm => (
                        <option key={pm.id} value={pm.id}>{pm.name} ({pm.empcode})</option>
                      ))}
                    </select>
                  </div>

                  <div className="flex flex-col space-y-1">
                    <div className="flex items-center justify-between">
                      <label className="text-[10px] md:text-[11px] font-bold text-slate-500 uppercase tracking-wider">Project Code *</label>
                      {expensePmId && (
                        <span className="text-[10px] font-bold text-indigo-600">
                          {filteredProjectsForExpense.length} PM project(s)
                        </span>
                      )}
                    </div>

                    {expensePmId && filteredProjectsForExpense.length > 0 && (
                      <select
                        value={filteredProjectsForExpense.some(p => p.project_code === expenseProjectCode) ? expenseProjectCode : ''}
                        onChange={e => {
                          const code = e.target.value;
                          if (!code) return;
                          setExpenseProjectCode(code);
                          const match = registeredProjects.find(p => p.project_code === code);
                          if (match) setExpenseProjectName(match.project_name);
                        }}
                        className="w-full bg-indigo-50/50 border border-indigo-200 rounded-xl px-3 py-2 text-xs font-bold text-[#2c2a57] outline-none mb-1.5"
                      >
                        <option value="">-- Select from Assigned PM's Projects --</option>
                        {filteredProjectsForExpense.map((p, idx) => (
                          <option key={idx} value={p.project_code}>
                            {p.project_code} — {p.project_name}
                          </option>
                        ))}
                      </select>
                    )}

                    <input
                      list="registered-projects-list-expense"
                      required
                      value={expenseProjectCode}
                      onChange={e => {
                        const val = e.target.value;
                        setExpenseProjectCode(val);
                        const match = registeredProjects.find(p => p.project_code?.toLowerCase() === val.trim().toLowerCase());
                        if (match) {
                          setExpenseProjectName(match.project_name);
                          const pmIds = getProjectPmIds(match);
                          if (!expensePmId && pmIds.size > 0) {
                            setExpensePmId([...pmIds][0]);
                          }
                        }
                      }}
                      placeholder="Type or select Active Project Code..."
                      className={`w-full bg-white border rounded-xl px-4 py-2.5 text-xs md:text-sm font-semibold text-[#2c2a57] outline-none transition-all shadow-3xs ${
                        isCodeClosed(expenseProjectCode) ? 'border-rose-500 bg-rose-50 text-rose-800' : 'border-slate-200 focus:border-indigo-400'
                      }`}
                    />
                    {isCodeClosed(expenseProjectCode) && (
                      <span className="text-[11px] font-bold text-rose-600 flex items-center gap-1 pt-1">
                        <Lock size={12} /> This project is CLOSED & LOCKED. New claims are disabled.
                      </span>
                    )}
                  </div>

                  <Input
                    label="Project Name *"
                    required
                    value={expenseProjectName}
                    onChange={e => setExpenseProjectName(e.target.value)}
                    placeholder="e.g. Jamnagar Plant Block C"
                  />

                  {expenseType === 'Employee' ? (
                    <>
                      <Input label="Employee Code *" required value={claimEmpCode} onChange={e => setClaimEmpCode(e.target.value)} placeholder="e.g. EMP-1045" />
                      <Input label="Employee Name *" required value={claimEmpName} onChange={e => setClaimEmpName(e.target.value)} placeholder="e.g. John Doe" />
                    </>
                  ) : (
                    <>
                      <Input label="Vendor / Supplier Name *" required value={vendorName} onChange={e => setVendorName(e.target.value)} placeholder="e.g. Shree Sai Hardware & Tools" />
                      <Input label="Vendor Bill / Invoice No. *" required value={vendorInvoiceNo} onChange={e => setVendorInvoiceNo(e.target.value)} placeholder="e.g. INV-2026-089" />
                    </>
                  )}
                </div>
              </div>

              <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 space-y-4">
                <h3 className="text-[10px] font-black uppercase text-slate-400 tracking-widest border-b border-slate-200 pb-2">2. Expense Details & Receipt</h3>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="flex flex-col space-y-1.5">
                    <label className="text-[10px] md:text-[11px] font-bold text-slate-500 uppercase tracking-wider">Expense Category *</label>
                    <select required value={claimCategory} onChange={e => setClaimCategory(e.target.value)} className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2.5 text-xs md:text-sm font-semibold text-slate-700 outline-none focus:border-indigo-400 transition-all shadow-3xs">
                      {expenseType === 'Employee' ? (
                        <>
                          <option value="Daily Allowance">Daily Allowance (DA)</option>
                          <option value="Transport">Travel & Transport</option>
                          <option value="Food">Food & Catering</option>
                          <option value="Material Purchase">Emergency Material Purchase</option>
                          <option value="Other">Other Expenses</option>
                        </>
                      ) : (
                        <>
                          <option value="Vendor Spot Bill">Vendor Spot Bill / Local Purchase</option>
                          <option value="Site Services">Urgent Site Services / Repair</option>
                          <option value="Transport">Site Logistics / Transport Hire</option>
                          <option value="Accommodation">Room / Guest House Utility Bill</option>
                          <option value="Other Vendor Expense">Other Vendor Expense</option>
                        </>
                      )}
                    </select>
                  </div>
                  <Input label="Total Amount Claimed (₹) *" type="number" required value={claimAmount} onChange={e => setClaimAmount(e.target.value)} placeholder="e.g. 1500" />
                </div>
                <Input
                  label="Site Purpose / Expense Notes (Optional)"
                  value={claimRemarks}
                  onChange={e => setClaimRemarks(e.target.value)}
                  placeholder="Brief description of site expense for Project Manager review..."
                />

                <div className="flex flex-col space-y-1.5 pt-1">
                  <label className="text-[10px] md:text-[11px] font-bold text-slate-500 uppercase tracking-wider">Attach Receipt / Vendor Bill Proof (PDF or Image) *</label>
                  <input
                    id="expenseFileInput"
                    type="file"
                    required
                    accept=".pdf,.png,.jpg,.jpeg"
                    onChange={e => setClaimFile(e.target.files[0])}
                    className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs md:text-sm font-semibold text-slate-600 outline-none file:mr-4 file:py-1.5 file:px-4 file:rounded-lg file:border-0 file:text-[10px] file:font-black file:uppercase file:bg-indigo-50 file:text-indigo-700 hover:file:bg-indigo-100 transition-all shadow-3xs cursor-pointer"
                  />
                </div>
              </div>

              <div className="bg-amber-50/50 p-4 rounded-xl border border-amber-200 space-y-3">
                <h3 className="text-[10px] font-black uppercase text-amber-600 tracking-widest border-b border-amber-200 pb-2">3. Client Billing Configuration</h3>

                <label className="flex items-center gap-3 cursor-pointer group bg-white p-3 rounded-lg border border-amber-100 hover:border-amber-300 transition-colors shadow-3xs">
                  <div className="relative flex items-center">
                    <input
                      type="checkbox"
                      className="sr-only"
                      checked={claimIsBillable}
                      onChange={(e) => setClaimIsBillable(e.target.checked)}
                    />
                    <div className={`w-10 h-5 bg-slate-200 rounded-full transition-colors ${claimIsBillable ? 'bg-[#0b9c54]' : ''}`}></div>
                    <div className={`absolute left-0.5 top-0.5 bg-white w-4 h-4 rounded-full transition-transform shadow-sm ${claimIsBillable ? 'translate-x-5' : ''}`}></div>
                  </div>
                  <div>
                    <span className={`text-sm font-bold block ${claimIsBillable ? 'text-[#0b9c54]' : 'text-slate-600'}`}>
                      {claimIsBillable ? "YES, Billable to Client (Reimbursable)" : "NO, Company Cost"}
                    </span>
                    <span className="text-[10px] text-slate-500 font-medium leading-tight block mt-0.5">
                      {claimIsBillable
                        ? "Routes to Project Manager -> Accounts for payout -> Invoice & Recovery Desk for client billing."
                        : "Routes to Project Manager -> Accounts for payout and closes as an internal project cost."}
                    </span>
                  </div>
                </label>
              </div>
            </div>

            <div className="p-5 bg-slate-50 border-t border-slate-200 flex justify-end">
              <Button type="submit" variant="primary" disabled={loading || isCodeClosed(expenseProjectCode)} className={`w-full sm:w-auto px-8 py-3 text-xs shadow-md ${expenseType === 'Vendor' ? 'bg-[#2c2a57] hover:bg-slate-800' : 'bg-indigo-600 hover:bg-indigo-700'}`}>
                {loading ? "Uploading..." : `Submit ${expenseType} Expense to PM`}
              </Button>
            </div>
          </Card>
        </form>
      )}

      {/* VIEW B: MANAGER PROPOSALS */}
      {activeTab === 'proposals' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 max-w-[1500px] animate-in fade-in duration-300">
          <div className="lg:col-span-4 xl:col-span-3 space-y-3">
            <h2 className="text-[10px] md:text-xs font-bold text-slate-400 uppercase tracking-widest px-1">Pending Field Sign-Off</h2>
            {proposals.length === 0 ? (
              <Card className="p-6 text-center text-slate-400 border-dashed border-2 text-sm bg-white">No adjustments requiring site handshake reconciliation.</Card>
            ) : (
              <div className="flex flex-col gap-3">
                {proposals.map(p => (
                  <div key={p.ticket_number} onClick={() => openProposal(p)} className={`p-4 rounded-xl border cursor-pointer transition-all ${selectedProposal?.ticket_number === p.ticket_number ? 'bg-indigo-50/40 border-[#2c2a57] shadow-xs' : 'bg-white border-slate-200 hover:border-slate-300'}`}>
                    <div className="flex justify-between items-start mb-2">
                      <span className="font-mono text-[#2c2a57] font-black text-xs md:text-sm">{p.ticket_number}</span>
                      <StatusBadge status={p.status} />
                    </div>
                    <p className="text-[11px] md:text-xs font-semibold text-slate-600 line-clamp-2">{p.project_name}</p>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="lg:col-span-8 xl:col-span-9">
            {selectedProposal ? (
              <div className="space-y-6">
                <Card className="overflow-hidden">
                  <div className="p-4 bg-slate-50 border-b border-slate-100 flex items-center space-x-2">
                    <AlertTriangle className="text-amber-500 shrink-0" size={16} />
                    <span className="font-bold text-[#2c2a57] text-xs md:text-sm uppercase tracking-wider line-clamp-1">Active Worksheet Modification Counter</span>
                  </div>

                  <div className="overflow-x-auto p-2 custom-scrollbar">
                    <table className="w-full text-left min-w-[850px]">
                      <thead>
                        <tr className="text-[10px] md:text-[11px] text-slate-400 border-b border-slate-100 uppercase font-bold tracking-wider bg-slate-50/50">
                          <th className="py-2.5 w-10 text-center">Row</th>
                          <th className="py-2.5 px-2">Material Specification</th>
                          <th className="py-2.5 px-2 w-[15%]">Brand</th>
                          <th className="py-2.5 px-2 w-[10%] text-center">Quantity</th>
                          <th className="py-2.5 px-2 w-[15%] text-center">Type</th>
                          <th className="py-2.5 px-2 w-[25%]">Purpose Justification</th>
                          <th className="py-2.5 w-10 text-center"></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {proposalItems.map((item, idx) => (
                          <tr key={idx} className="hover:bg-slate-50/30">
                            <td className="py-2 text-center font-mono text-[10px] md:text-xs text-slate-400 font-bold">{item.item_index}</td>
                            <td className="py-1 px-1"><input type="text" value={item.product_description} onChange={(e) => handleProposalCellChange(idx, 'product_description', e.target.value)} className="w-full bg-slate-50 border border-slate-200 rounded px-2 py-1.5 text-[11px] md:text-xs text-slate-800 focus:bg-white focus:border-[#2c2a57] outline-none" /></td>
                            <td className="py-1 px-1"><input type="text" value={item.make_brand || ''} onChange={(e) => handleProposalCellChange(idx, 'make_brand', e.target.value)} className="w-full bg-slate-50 border border-slate-200 rounded px-2 py-1.5 text-[11px] md:text-xs text-slate-700 focus:bg-white focus:border-[#2c2a57] outline-none" /></td>
                            <td className="py-1 px-1"><input type="number" value={item.quantity} onChange={(e) => handleProposalCellChange(idx, 'quantity', parseInt(e.target.value, 10) || 1)} className="w-full bg-slate-50 border border-slate-200 rounded text-center text-[11px] md:text-xs font-bold text-amber-700 focus:bg-white focus:border-[#2c2a57] outline-none py-1.5" /></td>
                            <td className="py-1 px-1">
                              <input
                                list="dynamic-material-types"
                                value={item.item_type || ''}
                                onChange={(e) => handleProposalCellChange(idx, 'item_type', e.target.value)}
                                placeholder="Select or type..."
                                className="w-full bg-slate-50 border border-slate-200 rounded px-1 py-1.5 text-[10px] md:text-[11px] font-semibold text-slate-700 focus:bg-white focus:border-[#2c2a57] outline-none"
                              />
                            </td>
                            <td className="py-1 px-1"><input type="text" value={item.purpose || ''} onChange={(e) => handleProposalCellChange(idx, 'purpose', e.target.value)} className="w-full bg-slate-50 border border-slate-200 rounded px-2 py-1.5 text-[11px] md:text-xs text-slate-600 focus:bg-white focus:border-[#2c2a57] outline-none" /></td>
                            <td className="py-1 text-center"><button type="button" onClick={() => removeProposalRow(idx)} className="text-slate-400 hover:text-rose-600 p-1"><Trash2 size={14} /></button></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <div className="pt-3 px-2 pb-2">
                      <button type="button" onClick={addProposalRow} className="flex items-center text-[11px] md:text-xs text-[#0b9c54] hover:text-[#098246] font-bold uppercase tracking-wider"><Plus size={14} className="mr-1" /> Append Row</button>
                    </div>
                  </div>

                  <div className="p-4 border-t border-slate-100 bg-slate-50 space-y-4">
                    <Input label="Your Counter Remarks (Required for adjustments)" value={coordinatorRemarks} onChange={e => setCoordinatorRemarks(e.target.value)} placeholder="Provide reasoning if adjustments or re-additions were made..." />
                    <div className="flex flex-col sm:flex-row justify-end gap-2 pt-1">
                      <Button variant="danger" onClick={handleCounterPush} disabled={loading} className="w-full sm:w-auto text-xs py-2.5"><MessageSquare size={14} /> <span>Propose Counter-Edits</span></Button>
                      <Button variant="success" onClick={handleFinalSignOff} disabled={loading} className="w-full sm:w-auto text-xs py-2.5"><Check size={14} /> <span>Approve & Sign-Off</span></Button>
                    </div>
                  </div>
                </Card>

                <Card className="p-4 space-y-4">
                  <div className="flex items-center space-x-2 text-slate-500 font-bold text-[10px] md:text-xs uppercase tracking-wider"><MessageSquare size={14} /><span>Negotiation Audit Ledger</span></div>
                  <div className="space-y-2.5 max-h-48 overflow-y-auto pr-1 custom-scrollbar">
                    {historyLogs.map((log, lIdx) => (
                      <div key={lIdx} className="p-3 rounded-lg bg-slate-50 border border-slate-100 flex flex-col space-y-1">
                        <div className="flex justify-between items-center text-[10px] font-bold"><span className="text-[#2c2a57]">{log.user_name}</span><span className="text-slate-400 font-mono">{log.timestamp}</span></div>
                        <p className="text-[10px] md:text-[11px] text-slate-400 font-mono italic">Action: {log.action_taken}</p>
                        {log.remarks && <p className="text-[11px] md:text-xs text-slate-700 font-medium bg-white p-2 rounded-md border border-slate-200 mt-1">{log.remarks}</p>}
                      </div>
                    ))}
                  </div>
                </Card>
              </div>
            ) : (
              <div className="h-64 border border-dashed border-slate-300 rounded-xl bg-white flex flex-col items-center justify-center text-slate-400 text-sm p-6 text-center"><p>Select a worksheet item from the profile stack to initialize cell modifications.</p></div>
            )}
          </div>
        </div>
      )}

      {/* VIEW C: LIVE PIPELINE PROGRESS STEPPER TRACKER */}
      {activeTab === 'history' && (
        <div className="space-y-4 max-w-5xl animate-in fade-in duration-300">
          <div className="flex items-center space-x-2"><Clock className="text-[#0b9c54]" size={18} /><h2 className="text-xs md:text-sm font-bold text-[#2c2a57] uppercase tracking-wider">Live Material Pipeline Tracker</h2></div>

          {history.length === 0 ? (
            <Card className="p-8 md:p-12 text-center text-slate-400 border-2 border-dashed border-slate-200 bg-white rounded-xl text-xs md:text-sm">
              <p>No active downstream material requisitions found in history logs.</p>
            </Card>
          ) : (
            history.map((ticket) => {
              const projectIsLocked = isCodeClosed(ticket.project_code);
              const canSubmitBranchQuote = !projectIsLocked && ['Pending Sourcing', 'Query Raised'].includes(ticket.status);
              const canLogGrn =
                !projectIsLocked && (
                  ['Dispatched', 'Partially Delivered', 'Partially Disbursed'].includes(ticket.status) ||
                  (ticket.status === 'Delivered - GRN Logged' && ['VEHICLE', 'ACCOMMODATION', 'SUBSCRIPTION'].includes(ticket.category))
                );

              const isFirstTime = ['Dispatched', 'Partially Disbursed'].includes(ticket.status);
              const buttonText = isFirstTime ? "Log Initial Receipt/GRN" : "Upload Next Monthly Log";

              return (
                <Card key={ticket.ticket_number} className="p-3 md:p-4 bg-white border border-slate-200 flex flex-col space-y-4 md:space-y-5">
                  <div className="flex flex-col sm:flex-row justify-between sm:items-start md:items-center bg-slate-50 p-3 rounded-xl border border-slate-100 gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-[#2c2a57] font-black text-xs md:text-sm">{ticket.ticket_number}</span>
                        <span className="text-[9px] md:text-[10px] font-bold text-slate-500 bg-white px-2 py-0.5 rounded border border-slate-200 uppercase tracking-tight">Cost Center: {ticket.project_code}</span>
                        {projectIsLocked && (
                          <span className="text-[9px] font-black bg-rose-100 text-rose-700 border border-rose-200 px-2 py-0.5 rounded uppercase flex items-center gap-1">
                            <Lock size={9} /> Project Closed
                          </span>
                        )}
                      </div>
                      <h3 className="text-[#2c2a57] text-xs md:text-sm font-bold mt-1 line-clamp-1">{ticket.project_name}</h3>
                    </div>
                    <div className="flex sm:justify-end shrink-0">
                      <StatusBadge status={ticket.status} />
                    </div>
                  </div>

                  <div className="overflow-x-auto custom-scrollbar pb-2">
                    <div className="grid grid-cols-5 min-w-[550px] md:min-w-full gap-2 relative pt-2">
                      <div className="text-center flex flex-col items-center relative group">
                        <div className={`w-7 h-7 md:w-8 md:h-8 rounded-full flex items-center justify-center border-2 font-bold text-[10px] md:text-xs transition-all relative ${
                          getStepStatus(ticket.status, 1) === 'completed' ? 'bg-emerald-50 border-emerald-400 text-emerald-600' :
                          getStepStatus(ticket.status, 1) === 'active' ? 'bg-indigo-50 border-indigo-400 text-indigo-600' :
                          'bg-slate-50 border-slate-200 text-slate-400'
                        }`}>
                          {getStepStatus(ticket.status, 1) === 'completed' ? <CheckCircle size={14} /> : "1"}
                        </div>
                        <span className={`text-[9px] md:text-[10px] font-bold mt-2 tracking-tight ${getStepStatus(ticket.status, 1) === 'active' ? 'text-indigo-600' : 'text-slate-600'}`}>Site Handshake</span>
                      </div>
                      <div className="text-center flex flex-col items-center relative group">
                        <div className={`w-7 h-7 md:w-8 md:h-8 rounded-full flex items-center justify-center border-2 font-bold text-[10px] md:text-xs transition-all relative ${
                          getStepStatus(ticket.status, 2) === 'completed' ? 'bg-emerald-50 border-emerald-400 text-emerald-600' :
                          getStepStatus(ticket.status, 2) === 'active' ? 'bg-cyan-50 border-cyan-400 text-cyan-600' :
                          'bg-slate-50 border-slate-200 text-slate-400'
                        }`}>
                          {getStepStatus(ticket.status, 2) === 'completed' ? <CheckCircle size={14} /> : "2"}
                        </div>
                        <span className={`text-[9px] md:text-[10px] font-bold mt-2 tracking-tight ${getStepStatus(ticket.status, 2) === 'active' ? 'text-cyan-600' : 'text-slate-400'}`}>Sourcing Hub</span>
                      </div>
                      <div className="text-center flex flex-col items-center relative group">
                        <div className={`w-7 h-7 md:w-8 md:h-8 rounded-full flex items-center justify-center border-2 font-bold text-[10px] md:text-xs transition-all relative ${
                          getStepStatus(ticket.status, 3) === 'completed' ? 'bg-emerald-50 border-emerald-400 text-emerald-600' :
                          getStepStatus(ticket.status, 3) === 'active' ? 'bg-amber-50 border-amber-400 text-amber-600' :
                          'bg-slate-50 border-slate-200 text-slate-400'
                        }`}>
                          {getStepStatus(ticket.status, 3) === 'completed' ? <CheckCircle size={14} /> : "3"}
                        </div>
                        <span className={`text-[9px] md:text-[10px] font-bold mt-2 tracking-tight ${getStepStatus(ticket.status, 3) === 'active' ? 'text-amber-600' : 'text-slate-400'}`}>Mgmt Approval</span>
                      </div>
                      <div className="text-center flex flex-col items-center relative group">
                        <div className={`w-7 h-7 md:w-8 md:h-8 rounded-full flex items-center justify-center border-2 font-bold text-[10px] md:text-xs transition-all relative ${
                          getStepStatus(ticket.status, 4) === 'completed' ? 'bg-emerald-50 border-emerald-400 text-emerald-600' :
                          getStepStatus(ticket.status, 4) === 'active' ? 'bg-purple-50 border-purple-400 text-purple-600' :
                          'bg-slate-50 border-slate-200 text-slate-400'
                        }`}>
                          {getStepStatus(ticket.status, 4) === 'completed' ? <CheckCircle size={14} /> : <FileText size={12} />}
                        </div>
                        <span className={`text-[9px] md:text-[10px] font-bold mt-2 tracking-tight ${getStepStatus(ticket.status, 4) === 'active' ? 'text-purple-600' : 'text-slate-400'}`}>Finance & PO</span>
                      </div>
                      <div className="text-center flex flex-col items-center relative group">
                        <div className={`w-7 h-7 md:w-8 md:h-8 rounded-full flex items-center justify-center border-2 font-bold text-[10px] md:text-xs transition-all relative ${
                          getStepStatus(ticket.status, 5) === 'completed' ? 'bg-[#0b9c54] border-[#0b9c54] text-white' :
                          getStepStatus(ticket.status, 5) === 'active' ? (ticket.status === 'Material Discrepancy Raised' ? 'bg-rose-50 border-rose-500 text-rose-600' : 'bg-emerald-50 border-[#0b9c54] text-[#0b9c54]') :
                          'bg-slate-50 border-slate-200 text-slate-400'
                        }`}>
                          {getStepStatus(ticket.status, 5) === 'completed' ? <CheckCircle size={14} /> : ticket.status === 'Material Discrepancy Raised' ? <AlertOctagon size={12} /> : <Truck size={12} />}
                        </div>
                        <span className={`text-[9px] md:text-[10px] font-bold mt-2 tracking-tight ${getStepStatus(ticket.status, 5) === 'completed' ? 'text-[#0b9c54]' : ticket.status === 'Material Discrepancy Raised' ? 'text-rose-600 font-black' : getStepStatus(ticket.status, 5) === 'active' ? 'text-[#0b9c54]' : 'text-slate-400'}`}>
                          {ticket.status === 'Material Discrepancy Raised' ? 'Discrepancy' : 'GRN Logging'}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Feature 1: Upload Vendor Quotation on Existing Sourcing / Query Tickets */}
                  {canSubmitBranchQuote && (
                    <div className="bg-indigo-50/50 p-3 md:p-4 border border-indigo-200 rounded-xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                      <div>
                        <h4 className="text-[#2c2a57] font-extrabold text-xs md:text-sm flex items-center gap-1.5">
                          <Receipt size={14} className="text-indigo-600" /> Branch Quotation Submission
                        </h4>
                        <p className="text-[10px] md:text-xs text-slate-500 mt-0.5">
                          Have a local vendor quotation? Upload it directly to route for PM Approval & Purchase PO generation.
                        </p>
                      </div>
                      <Button
                        variant="primary"
                        onClick={() => {
                          setQuoteModalTicket(ticket);
                          setModalQuotes([createEmptyQuoteRow()]);
                        }}
                        className="w-full sm:w-auto bg-[#2c2a57] hover:bg-slate-800 shadow-sm text-[11px] md:text-xs py-2"
                      >
                        <UploadCloud size={14} className="mr-1.5" /> Submit Vendor Quote
                      </Button>
                    </div>
                  )}

                  {canLogGrn && (
                    <div className="bg-slate-50 p-3 md:p-4 border border-slate-200 rounded-xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                      <div>
                        <h4 className="text-slate-800 font-extrabold text-xs md:text-sm flex items-center gap-1.5"><Truck size={14} className="text-indigo-600" /> Site Receipt / Logbook Update</h4>
                        <p className="text-[10px] md:text-xs text-slate-500 mt-0.5">Log physical material delivery or submit monthly vehicle/service logs.</p>
                      </div>
                      <Button
                        variant="primary"
                        onClick={() => setGrnModalTicket(ticket)}
                        className="w-full sm:w-auto bg-[#0b9c54] hover:bg-emerald-600 shadow-sm text-[11px] md:text-xs py-2 md:py-2.5"
                      >
                        <UploadCloud size={14} className="mr-1.5" /> {buttonText}
                      </Button>
                    </div>
                  )}

                  {ticket.status === 'Material Discrepancy Raised' && (
                    <div className="bg-rose-50 p-3 md:p-3.5 border border-rose-200 rounded-xl flex items-start gap-3">
                      <ShieldAlert size={18} className="text-rose-600 shrink-0 mt-0.5" />
                      <div>
                        <h5 className="font-bold text-[11px] md:text-xs text-rose-900">Material Defect / Shortage Flagged</h5>
                        <p className="text-[9px] md:text-[10px] text-rose-700 mt-0.5 leading-tight">An alert has been dispatched to the Purchase Executive & PM to initiate vendor replacement or credit note.</p>
                      </div>
                    </div>
                  )}
                </Card>
              );
            })
          )}
        </div>
      )}

      {/* FEATURE 1 MODAL: SUBMIT VENDOR QUOTATION FOR EXISTING TICKET */}
      {quoteModalTicket && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/60 backdrop-blur-sm p-0 sm:p-4 animate-in fade-in duration-200">
          <div className="bg-white rounded-t-2xl sm:rounded-2xl shadow-2xl max-w-3xl w-full border border-slate-200 overflow-hidden flex flex-col max-h-[90vh]">
            <div className="bg-[#2c2a57] p-4 text-white flex justify-between items-center shrink-0">
              <div className="flex items-center space-x-2.5">
                <div className="bg-white/20 p-1.5 rounded-lg"><Receipt size={16} className="text-emerald-300" /></div>
                <div>
                  <h3 className="font-extrabold text-xs md:text-sm uppercase tracking-wider">
                    Submit Vendor Quotation — {quoteModalTicket.ticket_number}
                  </h3>
                  <p className="text-[10px] text-slate-300">{quoteModalTicket.project_name}</p>
                </div>
              </div>
              <button onClick={() => setQuoteModalTicket(null)} className="text-slate-300 hover:text-white bg-white/10 p-1 rounded-full">
                <X size={16} />
              </button>
            </div>

            <div className="p-4 sm:p-5 overflow-y-auto custom-scrollbar flex-1 bg-slate-50">
              {renderQuotationRowsEditor('modal', modalQuotes)}
            </div>

            <div className="p-4 bg-white border-t border-slate-200 flex justify-end gap-2 shrink-0">
              <Button variant="ghost" onClick={() => setQuoteModalTicket(null)} disabled={loading} className="text-xs">
                Cancel
              </Button>
              <Button variant="success" onClick={handleModalQuoteSubmit} disabled={loading} className="text-xs px-6">
                {loading ? "Submitting..." : "Submit Quotation for Approval"}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* MULTI-MODE GRN & DISCREPANCY INSPECTION MODAL */}
      {grnModalTicket && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/60 backdrop-blur-sm p-0 sm:p-4 animate-in fade-in duration-200">
          <div className="bg-white rounded-t-2xl sm:rounded-2xl shadow-2xl max-w-lg w-full border border-slate-200 overflow-hidden flex flex-col max-h-[90vh] sm:max-h-[85vh]">
            <div className="bg-[#2c2a57] p-4 text-white flex justify-between items-center shrink-0">
              <div className="flex items-center space-x-2.5">
                <div className="bg-white/20 p-1.5 rounded-lg"><Truck size={16} className="text-emerald-400" /></div>
                <h3 className="font-extrabold text-[11px] md:text-sm uppercase tracking-wider">Site Inspection / Monthly Log</h3>
              </div>
              <button onClick={closeGrnModal} className="text-slate-300 hover:text-white bg-white/10 p-1 rounded-full transition-colors"><X size={16} /></button>
            </div>

            <div className="p-4 sm:p-5 space-y-4 overflow-y-auto custom-scrollbar flex-1">
              <div className="bg-slate-50 p-3 rounded-xl border border-slate-200 text-xs space-y-1">
                <div className="flex justify-between font-bold text-slate-800 border-b border-slate-100 pb-1.5 mb-1.5">
                  <span className="text-slate-500 uppercase tracking-widest text-[9px]">Ticket:</span>
                  <span className="font-mono text-[#2c2a57] text-[11px]">{grnModalTicket.ticket_number}</span>
                </div>
                <div className="flex justify-between text-slate-600">
                  <span className="text-slate-500 uppercase tracking-widest text-[9px]">Project:</span>
                  <span className="font-bold truncate max-w-[200px] sm:max-w-[250px] text-[11px]">{grnModalTicket.project_name}</span>
                </div>
              </div>

              <div className="space-y-2">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest block">Select Delivery Inspection Outcome *</label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setReceiptType('CLEAN')}
                    className={`p-3 rounded-xl border text-center transition-all flex sm:flex-col items-center justify-start sm:justify-center gap-3 sm:gap-1.5 ${receiptType === 'CLEAN' ? 'bg-emerald-50 border-emerald-500 text-emerald-800 shadow-3xs font-extrabold' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'}`}
                  >
                    <CheckCircle2 size={16} className={receiptType === 'CLEAN' ? 'text-emerald-600' : 'text-slate-400'} />
                    <span className="text-[11px]">
                      {grnModalTicket?.category === 'SUBSCRIPTION' ? 'Subscription Active' :
                       grnModalTicket?.category === 'VEHICLE' ? 'Log OK' :
                       '100% Delivered'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setReceiptType('PARTIAL')}
                    className={`p-3 rounded-xl border text-center transition-all flex sm:flex-col items-center justify-start sm:justify-center gap-3 sm:gap-1.5 ${receiptType === 'PARTIAL' ? 'bg-amber-50 border-amber-500 text-amber-800 shadow-3xs font-extrabold' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'}`}
                  >
                    <Clock size={16} className={receiptType === 'PARTIAL' ? 'text-amber-600' : 'text-slate-400'} />
                    <span className="text-[11px]">Short Delivery</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setReceiptType('DISCREPANCY')}
                    className={`p-3 rounded-xl border text-center transition-all flex sm:flex-col items-center justify-start sm:justify-center gap-3 sm:gap-1.5 ${receiptType === 'DISCREPANCY' ? 'bg-rose-50 border-rose-500 text-rose-800 shadow-3xs font-extrabold' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'}`}
                  >
                    <AlertOctagon size={16} className={receiptType === 'DISCREPANCY' ? 'text-rose-600' : 'text-slate-400'} />
                    <span className="text-[11px]">Damage / Issue</span>
                  </button>
                </div>
              </div>

              {receiptType === 'DISCREPANCY' && (
                <div className="bg-rose-50/60 border border-rose-200 p-3 sm:p-4 rounded-xl space-y-2 animate-in fade-in duration-200">
                  <div className="space-y-1">
                    <label className="text-[9px] sm:text-[10px] font-extrabold text-rose-800 uppercase tracking-wider block">Discrepancy Category *</label>
                    <select
                      value={discrepancyCategory}
                      onChange={e => setDiscrepancyCategory(e.target.value)}
                      className="w-full bg-white border border-rose-300 rounded-lg p-2 text-[11px] font-bold text-rose-900 outline-none focus:ring-2 focus:ring-rose-500"
                    >
                      <option value="Damaged Goods">Physical Goods Damaged in Transit</option>
                      <option value="Quantity Shortage">Major Quantity Shortage / Missing Items</option>
                      <option value="Wrong Brand/Spec">Wrong Brand / Non-Compliant Material</option>
                      <option value="Quality Defect">Failed Site Quality Inspection Test</option>
                    </select>
                  </div>
                  <p className="text-[9px] text-rose-700 font-medium leading-tight">Submitting this will flag the ticket in red and alert Sourcing Exec & PM to pause payment release.</p>
                </div>
              )}

              {grnModalTicket?.category === 'VEHICLE' && (
                <div className="bg-indigo-50/40 border border-indigo-100 p-3 sm:p-4 rounded-xl space-y-3">
                  <label className="text-[10px] font-black text-indigo-800 uppercase tracking-widest block border-b border-indigo-100 pb-1.5">
                    Variable Usage & Extra Charges (Optional)
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <Input label="Extra KM Driven" type="number" value={extraKm} onChange={e => setExtraKm(e.target.value)} placeholder="e.g. 150" />
                    <Input label="Rate / KM (₹)" type="number" value={extraKmRate} onChange={e => setExtraKmRate(e.target.value)} placeholder="e.g. 12" />
                    <Input label="Extra Fuel / Utility (₹)" type="number" value={extraFuelCharges} onChange={e => setExtraFuelCharges(e.target.value)} placeholder="e.g. 2500" />
                  </div>
                </div>
              )}

              <div className="space-y-3 sm:space-y-4">
                <Input
                  label={receiptType === 'DISCREPANCY' ? "Detailed Defect Description & Remarks *" : "Delivery Notes & Inspector Remarks"}
                  value={grnRemarks}
                  onChange={e => setGrnRemarks(e.target.value)}
                  placeholder={receiptType === 'DISCREPANCY' ? "Describe exactly what is broken/missing..." : "e.g. Logbook attached for current month..."}
                />

                <div className="bg-slate-100 border border-slate-200 p-3 rounded-xl space-y-2">
                  <label className="text-[9px] sm:text-[10px] font-extrabold text-slate-600 uppercase tracking-widest flex items-center gap-1.5">
                    <UploadCloud size={14} />
                    {receiptType === 'DISCREPANCY' ? 'Attach Photo Proof *' :
                     grnModalTicket?.category === 'VEHICLE' ? 'Attach Logbook Sheet (PDF/Image) *' :
                     grnModalTicket?.category === 'SUBSCRIPTION' ? 'Attach License/Invoice Proof (PDF/Image) *' :
                     'Attach Delivery Challan / GRN (PDF/Image) *'}
                  </label>
                  <input
                    type="file"
                    accept=".pdf,.doc,.docx,.png,.jpg,.jpeg"
                    onChange={e => setGrnFile(e.target.files[0])}
                    className="w-full text-[10px] sm:text-xs file:mr-2 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-[9px] file:sm:text-[10px] file:font-bold file:uppercase file:bg-slate-300 file:text-slate-700 hover:file:bg-slate-400 bg-white border border-slate-200 rounded-lg p-1 text-slate-500 cursor-pointer"
                  />
                  {grnFile && <p className="text-[9px] font-bold text-emerald-600 pt-1 flex items-center gap-1"><CheckCircle2 size={12} /> {grnFile.name} attached.</p>}
                </div>
              </div>
            </div>

            <div className="p-4 bg-slate-50 border-t border-slate-200 flex flex-col-reverse sm:flex-row justify-end gap-2 shrink-0">
              <Button variant="ghost" onClick={closeGrnModal} disabled={loading} className="w-full sm:w-auto px-5 text-[11px] sm:text-xs font-bold py-2.5 sm:py-2">Cancel</Button>
              <Button
                variant="primary"
                onClick={submitGrn}
                disabled={loading}
                className={`w-full sm:w-auto px-6 text-[11px] sm:text-xs font-bold shadow-sm py-2.5 sm:py-2 ${receiptType === 'DISCREPANCY' ? 'bg-rose-600 hover:bg-rose-700' : 'bg-[#0b9c54] hover:bg-emerald-600'}`}
              >
                {loading ? "Processing..." : receiptType === 'DISCREPANCY' ? "Raise Alert" : "Submit Receipt / Log"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}