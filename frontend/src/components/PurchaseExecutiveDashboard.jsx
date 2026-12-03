// src/components/PurchaseExecutiveDashboard.jsx
import React, { useState, useEffect, useCallback } from 'react';
import axios from 'axios';
import { 
  ShoppingCart, FileCheck, CheckCircle2, Clock, Trash2, Send, Plus, 
  Download, Edit3, FileText, AlertCircle, ShieldAlert, Truck, ExternalLink, 
  MessageSquare, X, AlertOctagon, Paperclip, Save, Check, AlertTriangle,
  Layers, BellRing, Calendar, PackageCheck, History, Zap
} from 'lucide-react';
import { Card, Button, StatusBadge, Input } from './ui/SharedUI';
// 🎯 REQUIRED ASSETS FOR DOCUMENT RENDERING
import aarviLogo from '../assets/logo.png';
import Letterhead from '../assets/letter_head.jpg';

const API_BASE_URL = "https://aarvi-procure-system.onrender.com/api";

export default function PurchaseExecutiveDashboard({ currentUser }) {
  const storedSession = localStorage.getItem('aarvi_session') || sessionStorage.getItem('aarvi_session');
  const activeUser = currentUser || (storedSession ? JSON.parse(storedSession) : {});
  const currentUserId = activeUser.id || 1;
  const currentUserName = activeUser.name || "Purchase Executive";
  const currentUserRole = activeUser.role || "Purchase Executive";

  // 'sourcing' | 'direct_ticket' | 'arc_vault' | 'balance_alerts' | 'history'
  const [activeTab, setActiveTab] = useState('sourcing');
  
  // Sourcing State
  const [sourcingTickets, setSourcingTickets] = useState([]);
  const [quotes, setQuotes] = useState({}); 
  
  // Ledger / History Document State
  const [history, setHistory] = useState([]);
  const [selectedHistoryTicket, setSelectedHistoryTicket] = useState(null);
  const [historyPoItems, setHistoryPoItems] = useState([]); 
  const [historyLogs, setHistoryLogs] = useState([]);
  const [savedHtml, setSavedHtml] = useState(null);

  // Modal Preview State
  const [previewDoc, setPreviewDoc] = useState(null);

  // Shared State
  const [selectedTicket, setSelectedTicket] = useState(null);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);
  const [saveLoading, setSaveLoading] = useState(false);
  const [alert, setAlert] = useState(null);
  const [usageEscalateRemarks, setUsageEscalateRemarks] = useState('');
  const [vendors, setVendors] = useState([]);
  
  // 🎯 Self-Learning Material Types State
  const [dynamicMaterialTypes, setDynamicMaterialTypes] = useState(['Consumable', 'Asset']);

  // =========================================================================
  // 🎯 UPDATE #2A: ANNUAL RATE CONTRACTS (ARC VAULT & OPTION A DRAWDOWN)
  // =========================================================================
  const [arcContracts, setArcContracts] = useState([]);
  const [selectedArcForLogs, setSelectedArcForLogs] = useState(null);
  const [arcDrawdownLogs, setArcDrawdownLogs] = useState([]);
  const [arcForm, setArcForm] = useState({
    vendor_name: '',
    vendor_address: '',
    vendor_contact: '',
    vendor_email: '',
    product_description: '',
    make_brand: '',
    unit_price: '',
    gst_percentage: 18,
    total_quantity: '',
    valid_from: new Date().toISOString().split('T')[0],
    valid_until: new Date(new Date().setFullYear(new Date().getFullYear() + 1)).toISOString().split('T')[0],
    payment_terms: '100% against Invoice on ARC Drawdown',
    advance_percentage: 0,
    balance_due_days: 30,
    remarks: ''
  });
  const [arcContractFile, setArcContractFile] = useState(null);

  // Per-item ARC Drawdown selection inside Sourcing Hub: { [item_index]: { arc_id, invoice_no, invoice_date, remarks, file } }
  const [itemArcSelections, setItemArcSelections] = useState({});
  const [arcSubmittingItem, setArcSubmittingItem] = useState(null);

  // =========================================================================
  // 🎯 UPDATE #2B: 5-DAY MILESTONE BALANCE DUE ALERTS & PM APPROVAL PACKET
  // =========================================================================
  const [balanceAlerts, setBalanceAlerts] = useState([]);
  const [showFiveDayPopup, setShowFiveDayPopup] = useState(false);
  const [popupDismissed, setPopupDismissed] = useState(false);
  const [balancePacketForms, setBalancePacketForms] = useState({}); // { [po_number]: { invoice_no, remarks, file } }
  const [balancePacketSubmitting, setBalancePacketSubmitting] = useState(null);

  // =========================================================================
  // 🎯 UPDATE #3: DIRECT TICKET CREATION BY PURCHASE STATE
  // =========================================================================
  const [registeredProjects, setRegisteredProjects] = useState([]);
  const [projectManagers, setProjectManagers] = useState([]);
  const [siteManagers, setSiteManagers] = useState([]);
  const [directTicketSubmitting, setDirectTicketSubmitting] = useState(false);
  const [directForm, setDirectForm] = useState({
    project_code: '',
    project_name: '',
    category: 'GOODS',
    assigned_project_manager_id: '',
    assigned_site_manager_id: '',
    remarks: ''
  });
  const [directItems, setDirectItems] = useState([
    {
      product_description: '',
      make_brand: '',
      quantity: 1,
      item_type: 'Consumable',
      purpose: 'Direct Purchase Procurement',
      is_reimbursable: false
    }
  ]);

  const fetchVendorsAndTypes = useCallback(async () => {
    try {
      const res = await axios.get(`${API_BASE_URL}/vendors`);
      setVendors(res.data);
      const typeRes = await axios.get(`${API_BASE_URL}/system/material-types`);
      if (typeRes.data && typeRes.data.length > 0) {
        setDynamicMaterialTypes(typeRes.data);
      }
    } catch (err) { console.error("Failed to load vendor directory or types", err); }
  }, []);

  const fetchDirectTicketMetadata = useCallback(async () => {
    try {
      const [projRes, pmRes, smRes] = await Promise.all([
        axios.get(`${API_BASE_URL}/projects`),
        axios.get(`${API_BASE_URL}/users/by-role`, { params: { role: 'Project Manager' } }),
        axios.get(`${API_BASE_URL}/users/by-role`, { params: { role: 'Site Manager' } })
      ]);
      if (Array.isArray(projRes.data)) setRegisteredProjects(projRes.data);
      if (Array.isArray(pmRes.data)) setProjectManagers(pmRes.data);
      if (Array.isArray(smRes.data)) setSiteManagers(smRes.data);
    } catch (err) {
      console.error("Failed to load project/manager directories for direct ticket", err);
    }
  }, []);

  const fetchArcContracts = useCallback(async () => {
    try {
      const res = await axios.get(`${API_BASE_URL}/arc-contracts`);
      if (Array.isArray(res.data)) {
        setArcContracts(res.data);
      }
    } catch (err) {
      console.debug("ARC contracts endpoint idle or empty", err);
    }
  }, []);

  const fetchMilestoneBalanceAlerts = useCallback(async () => {
    try {
      const res = await axios.get(`${API_BASE_URL}/purchase-orders/milestone-due-alerts`);
      const list = Array.isArray(res.data) ? res.data : [];
      setBalanceAlerts(list);
      // Trigger 5-day warning pop-up automatically if any pending balance has <= 5 days left
      const urgent = list.filter(a => Number(a.days_left) <= 5 && !a.pm_approval_requested);
      if (urgent.length > 0 && !popupDismissed) {
        setShowFiveDayPopup(true);
      }
    } catch (err) {
      console.debug("Milestone balance alerts sync idle", err);
    }
  }, [popupDismissed]);

  const fetchPendingSourcing = useCallback(async () => {
    setLoading(true);
    try {
      const [sourcingRes, extraUsageRes] = await Promise.all([
        axios.get(`${API_BASE_URL}/requisitions/pending-sourcing`),
        axios.get(`${API_BASE_URL}/requisitions/purchase-history`) 
      ]);
      
      const standardSourcing = sourcingRes.data;
      const extraUsageIntercepts = extraUsageRes.data.filter(t => t.status === "Extra Usage - Pending Purchase");
      
      const combined = [...standardSourcing, ...extraUsageIntercepts];
      setSourcingTickets(combined);
      return combined;
    } catch (err) {
      console.error(err);
      return [];
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchHistory = useCallback(async () => {
    setLoading(true);
    try {
      const res = await axios.get(`${API_BASE_URL}/requisitions/purchase-history`);
      setHistory(res.data);
    } catch (err) { console.error(err); } 
    finally { setLoading(false); }
  }, []);

  useEffect(() => {
    let isMounted = true;
    setTimeout(() => {
      if (!isMounted) return;
      fetchVendorsAndTypes();
      fetchDirectTicketMetadata();
      fetchArcContracts();
      fetchMilestoneBalanceAlerts();
      if (activeTab === 'sourcing') fetchPendingSourcing();
      if (activeTab === 'history') fetchHistory();
    }, 0);
    return () => { isMounted = false; };
  }, [
    activeTab,
    fetchPendingSourcing,
    fetchHistory,
    fetchVendorsAndTypes,
    fetchDirectTicketMetadata,
    fetchArcContracts,
    fetchMilestoneBalanceAlerts
  ]);

  const switchTab = (tab) => {
    setActiveTab(tab);
    setSelectedTicket(null);
    setSelectedHistoryTicket(null);
    setAlert(null);
  };

  // Active, unexpired ARC contracts with positive balance
  const activeValidArcs = arcContracts.filter(arc => {
    const rem = Number(arc.remaining_quantity || 0);
    const todayStr = new Date().toISOString().split('T')[0];
    const notExpired = !arc.valid_until || arc.valid_until >= todayStr;
    return arc.is_active !== false && rem > 0 && notExpired;
  });

  const buildStructuredPaymentTermsText = (advPct, balDays) => {
    const adv = parseFloat(advPct) || 0;
    const days = parseInt(balDays) || 0;
    if (adv >= 100) return "100% Advance Payment";
    if (adv > 0 && days > 0) {
      const remPct = Math.max(0, 100 - adv);
      return `${adv}% Advance & ${remPct}% Balance within ${days} Days`;
    }
    if (adv === 0 && days > 0) {
      return `100% Payment within ${days} Days`;
    }
    return "100% Payment on Delivery";
  };

  const openSourcingTicket = async (ticket) => {
    setSelectedTicket(ticket);
    setQuotes({});
    setItemArcSelections({});
    setAlert(null);
    setUsageEscalateRemarks('');
    try {
      const itemRes = await axios.get(`${API_BASE_URL}/requisitions/${ticket.ticket_number}/items`);
      setItems(itemRes.data);
      
      const histRes = await axios.get(`${API_BASE_URL}/requisitions/${ticket.ticket_number}/history`);
      setHistoryLogs(histRes.data);

      const initialQuotes = {};
      itemRes.data.forEach(item => {
        initialQuotes[item.item_index] = [{
          vendor_name: '',
          vendor_address: '',
          vendor_contact: '',
          vendor_email: '',
          unit_price: '',
          base_total_value: 0,
          gst_percentage: 18,
          total_amount: 0,
          net_amount_payable: 0,
          advance_percentage: '',
          balance_due_days: '',
          payment_terms: '100% Payment on Delivery',
          security_deposit_amount: '',
          billing_trigger_date: '5',
          contract_tenure_months: '12', 
          time_of_delivery: ticket.category === 'GOODS' ? '7 Days' : ticket.category === 'VEHICLE' ? '12 Months' : '30 Days Notice',
          delivery_address: '',
          site_contact_person: '',
          site_contact_phone: '',
          special_terms: '',
          quality_remarks: ''
        }];
      });
      setQuotes(initialQuotes);
      
      setTimeout(() => {
        document.getElementById('sourcing-detail-view')?.scrollIntoView({ behavior: 'smooth' });
      }, 100);
    } catch (err) { console.error(err); }
  };

  const openHistoryTicket = async (ticket) => {
    setSelectedHistoryTicket(ticket);
    setHistoryPoItems([]);
    setHistoryLogs([]);
    setSavedHtml(null); 
    setLoading(true);
    try {
      const quotesRes = await axios.get(`${API_BASE_URL}/requisitions/${ticket.ticket_number}/quotations`);
      const winningLines = quotesRes.data.filter(q => q.is_selected === true);
      setHistoryPoItems(winningLines);
      
      const calcTotal = winningLines.reduce((acc, curr) => acc + (curr.net_amount_payable || curr.base_total_value || 0), 0);
      setSelectedHistoryTicket(prev => ({ ...prev, grand_total: calcTotal }));
      
      const histRes = await axios.get(`${API_BASE_URL}/requisitions/${ticket.ticket_number}/history`);
      setHistoryLogs(histRes.data);
      
      try {
        const poRes = await axios.get(`${API_BASE_URL}/requisitions/${ticket.ticket_number}/po`);
        if (poRes.data && poRes.data.po_number) {
          const templateRes = await axios.get(`${API_BASE_URL}/purchase-orders/${poRes.data.po_number}/template`);
          if (templateRes.data && templateRes.data.html_content) {
            setSavedHtml(templateRes.data.html_content);
          }
        }
      } catch (err) {
        // Ignore errors; just means no template has been saved yet
      }
      setTimeout(() => {
        document.getElementById('history-detail-view')?.scrollIntoView({ behavior: 'smooth' });
      }, 100);
    } catch (err) {
      console.error("Error loading finalized matrix", err);
    } finally {
      setLoading(false);
    }
  };

  const handlePreviewFile = (url, title) => {
    if (!url) return;
    let fullUrl = url.startsWith('/') ? `https://aarvi-procure-system.onrender.com${url}` : url;
    setPreviewDoc({ url: fullUrl, title });
  };

  const handleSaveEdits = async () => {
    if (!selectedHistoryTicket) return;
    const element = document.getElementById('printable-po');
    if (!element) return;
    setSaveLoading(true);
    try {
      const poRes = await axios.get(`${API_BASE_URL}/requisitions/${selectedHistoryTicket.ticket_number}/po`);
      if (poRes.data && poRes.data.po_number) {
        await axios.put(`${API_BASE_URL}/purchase-orders/${poRes.data.po_number}/template`, {
          html_content: element.innerHTML
        });
        setAlert({ type: 'success', message: `Saved custom edits for PO ${poRes.data.po_number} successfully!` });
      } else {
        setAlert({ type: 'error', message: "Cannot save. Purchase Order has not been formally generated yet." });
      }
    } catch (err) {
      setAlert({ type: 'error', message: "Failed to save template edits to database." });
    } finally {
      setSaveLoading(false);
    }
  };

  const handleQuoteChange = (itemIndex, quoteIndex, field, value) => {
    setQuotes(prev => {
      const updatedItemQuotes = [...prev[itemIndex]];
      updatedItemQuotes[quoteIndex] = { ...updatedItemQuotes[quoteIndex], [field]: value };
      return { ...prev, [itemIndex]: updatedItemQuotes };
    });
  };

  const handleMilestoneTermsChange = (itemIndex, quoteIndex, newAdvPct, newBalDays) => {
    const autoTerms = buildStructuredPaymentTermsText(newAdvPct, newBalDays);
    setQuotes(prev => {
      const updatedItemQuotes = [...prev[itemIndex]];
      updatedItemQuotes[quoteIndex] = {
        ...updatedItemQuotes[quoteIndex],
        advance_percentage: newAdvPct,
        balance_due_days: newBalDays,
        payment_terms: autoTerms
      };
      return { ...prev, [itemIndex]: updatedItemQuotes };
    });
  };

  const handleAmountChange = (itemIndex, quoteIndex, newUnit, newGst, qty) => {
    const unitVal = parseFloat(newUnit) || 0;
    const gstVal = parseFloat(newGst) || 0;
    const quantity = parseFloat(qty) || 1;
    
    const base = unitVal * quantity;
    const net = base + (base * (gstVal / 100));
    
    setQuotes(prev => {
      const updatedItemQuotes = [...prev[itemIndex]];
      updatedItemQuotes[quoteIndex] = { 
        ...updatedItemQuotes[quoteIndex], 
        unit_price: newUnit,
        gst_percentage: newGst, 
        base_total_value: base,
        net_amount_payable: net
      };
      return { ...prev, [itemIndex]: updatedItemQuotes };
    });
  };

  const handleItemQuantityChange = (indexToUpdate, newQuantity) => {
    const qty = parseInt(newQuantity) || 1;
    setItems(prevItems => prevItems.map(item =>
      item.item_index === indexToUpdate ? { ...item, quantity: qty } : item
    ));
    setQuotes(prev => {
      const updatedItemQuotes = [...(prev[indexToUpdate] || [])];
      const recalculatedQuotes = updatedItemQuotes.map(quote => {
        const unitVal = parseFloat(quote.unit_price) || 0;
        const gstVal = parseFloat(quote.gst_percentage) || 0;
        
        const base = unitVal * qty;
        const net = base + (base * (gstVal / 100));
        
        return {
          ...quote,
          base_total_value: base,
          net_amount_payable: net
        };
      });
      return { ...prev, [indexToUpdate]: recalculatedQuotes };
    });
  };

  const handleItemClassificationChange = (indexToUpdate, newType) => {
    setItems(prevItems => prevItems.map(item =>
      item.item_index === indexToUpdate ? { ...item, item_type: newType } : item
    ));
  };

  const addQuoteBox = (itemIndex) => {
    setQuotes(prev => ({
      ...prev, [itemIndex]: [...(prev[itemIndex] || []), {
        vendor_name: '',
        vendor_address: '',
        vendor_contact: '',
        vendor_email: '',
        unit_price: '',
        base_total_value: 0,
        gst_percentage: 18,
        total_amount: 0,
        net_amount_payable: 0,
        advance_percentage: '',
        balance_due_days: '',
        payment_terms: '100% Payment on Delivery',
        security_deposit_amount: '', 
        billing_trigger_date: '5', 
        contract_tenure_months: '12',
        time_of_delivery: selectedTicket?.category === 'GOODS' ? '7 Days' : selectedTicket?.category === 'VEHICLE' ? '12 Months' : '30 Days Notice',
        delivery_address: '',
        site_contact_person: '',
        site_contact_phone: '',
        special_terms: '',
        quality_remarks: ''
      }]
    }));
  };

  const removeQuoteBox = (itemIndex, quoteIndex) => {
    setQuotes(prev => {
      const updated = prev[itemIndex].filter((_, i) => i !== quoteIndex);
      return { ...prev, [itemIndex]: updated };
    });
  };

  const handlePushToManagement = async () => {
    const flatQuotations = [];
    const isRecurring = ['VEHICLE', 'ACCOMMODATION', 'SUBSCRIPTION'].includes(selectedTicket?.category);
    
    for (const [itemIndex, itemQuotes] of Object.entries(quotes)) {
      const matchingLineItem = items.find(i => i.item_index === parseInt(itemIndex)) || {};
      
      itemQuotes.forEach(q => {
        if (q.vendor_name && q.base_total_value) {
          flatQuotations.push({
            item_index: parseInt(itemIndex),
            vendor_name: q.vendor_name,
            vendor_address: q.vendor_address || "",
            vendor_contact: q.vendor_contact || "",
            vendor_email: q.vendor_email || "",
            unit_price: parseFloat(q.unit_price) || 0,
            base_total_value: parseFloat(q.base_total_value) || 0,
            gst_percentage: parseFloat(q.gst_percentage) || 18,
            total_amount: parseFloat(q.net_amount_payable) || 0,
            net_amount_payable: parseFloat(q.net_amount_payable) || 0,
            payment_terms: q.payment_terms || "100% Payment on Delivery",
            advance_percentage: parseFloat(q.advance_percentage) || 0,
            balance_due_days: parseInt(q.balance_due_days) || 0,
            time_of_delivery: q.time_of_delivery || "Standard",
            delivery_address: q.delivery_address || "",
            site_contact_person: q.site_contact_person || "",
            site_contact_phone: q.site_contact_phone || "",
            special_terms: q.special_terms || "",
            quality_remarks: q.quality_remarks || "",
            file_url: q.file_url || "", 
            
            security_deposit_amount: parseFloat(q.security_deposit_amount) || 0.0,
            billing_trigger_date: parseInt(q.billing_trigger_date) || 5,
            contract_tenure_months: parseInt(q.contract_tenure_months) || 12,
            is_recurring: isRecurring,
            monthly_rate: isRecurring ? (parseFloat(q.unit_price) || 0) : 0,
            product_description: matchingLineItem.product_description || "",
            make_brand: matchingLineItem.make_brand || "",
            quantity: parseInt(matchingLineItem.quantity) || 1
          });
        }
      });
    }
    
    if (flatQuotations.length === 0) {
      setAlert({ type: 'error', message: "Enter at least one valid vendor quote (Name & Unit Price) before submitting." });
      return;
    }
    setLoading(true);
    try {
      const res = await axios.post(`${API_BASE_URL}/requisitions/${selectedTicket.ticket_number}/quotations`, { 
        quotations: flatQuotations,
        items: items
      });
      setAlert({ type: 'success', message: `Matrix Submitted! System routing triggered: ${res.data.status}.` });
      setSelectedTicket(null);
      fetchPendingSourcing();
    } catch (err) { 
      setAlert({ type: 'error', message: "Failed to dispatch quotations data." }); 
    } finally { 
      setLoading(false); 
    }
  };

  // =========================================================================
  // 🎯 UPDATE #3 HANDLERS: RAISE DIRECT TICKET BY PURCHASE
  // =========================================================================
  const handleDirectProjectCodeChange = (val) => {
    const matched = registeredProjects.find(
      p => p.project_code?.toLowerCase() === val.trim().toLowerCase()
    );
    setDirectForm(prev => ({
      ...prev,
      project_code: val,
      project_name: matched ? matched.project_name : prev.project_name,
      assigned_project_manager_id:
        matched?.default_pm_id && !prev.assigned_project_manager_id
          ? String(matched.default_pm_id)
          : prev.assigned_project_manager_id
    }));
  };

  const handleAddDirectItemRow = () => {
    setDirectItems(prev => [
      ...prev,
      {
        product_description: '',
        make_brand: '',
        quantity: 1,
        item_type: 'Consumable',
        purpose: 'Direct Purchase Procurement',
        is_reimbursable: false
      }
    ]);
  };

  const handleRemoveDirectItemRow = (idx) => {
    if (directItems.length <= 1) return;
    setDirectItems(prev => prev.filter((_, i) => i !== idx));
  };

  const handleDirectItemChange = (idx, field, val) => {
    setDirectItems(prev => prev.map((row, i) => (i === idx ? { ...row, [field]: val } : row)));
  };

  const handleCreateDirectTicketSubmit = async (e) => {
    e.preventDefault();
    if (!directForm.project_code.trim() || !directForm.project_name.trim()) {
      return setAlert({ type: 'error', message: 'Project Code and Project Name are mandatory.' });
    }
    if (!directForm.assigned_project_manager_id) {
      return setAlert({ type: 'error', message: 'Assigned Project Manager is mandatory so commercial sign-off stays tracked.' });
    }
    const validRows = directItems.filter(r => r.product_description && r.product_description.trim());
    if (validRows.length === 0) {
      return setAlert({ type: 'error', message: 'Add at least one item description before raising the direct ticket.' });
    }

    setDirectTicketSubmitting(true);
    setAlert(null);
    try {
      const payload = {
        project_code: directForm.project_code.trim(),
        project_name: directForm.project_name.trim(),
        creator_id: currentUserId,
        creator_name: currentUserName,
        creator_role: currentUserRole,
        category: directForm.category,
        assigned_project_manager_id: parseInt(directForm.assigned_project_manager_id),
        assigned_site_manager_id: directForm.assigned_site_manager_id ? parseInt(directForm.assigned_site_manager_id) : null,
        remarks: directForm.remarks || '',
        items: validRows.map(r => ({
          product_description: r.product_description.trim(),
          make_brand: r.make_brand || '',
          quantity: Math.max(1, parseInt(r.quantity) || 1),
          item_type: r.item_type || 'Consumable',
          purpose: r.purpose || 'Direct Purchase Procurement',
          is_reimbursable: !!r.is_reimbursable
        }))
      };

      const res = await axios.post(`${API_BASE_URL}/requisitions/purchase-direct`, payload);
      const createdTicketNo = res.data?.ticket_number;

      // Reset form cleanly
      setDirectForm({
        project_code: '',
        project_name: '',
        category: 'GOODS',
        assigned_project_manager_id: '',
        assigned_site_manager_id: '',
        remarks: ''
      });
      setDirectItems([
        {
          product_description: '',
          make_brand: '',
          quantity: 1,
          item_type: 'Consumable',
          purpose: 'Direct Purchase Procurement',
          is_reimbursable: false
        }
      ]);

      fetchDirectTicketMetadata();
      setActiveTab('sourcing');
      const updatedQueue = await fetchPendingSourcing();
      const createdObj = updatedQueue.find(t => t.ticket_number === createdTicketNo);
      if (createdObj) {
        await openSourcingTicket(createdObj);
      }

      setAlert({
        type: 'success',
        message: `Direct Ticket ${createdTicketNo} created (Origin: Purchase Direct)! Ready below for ARC Drawdown or Vendor Quotations.`
      });
    } catch (err) {
      setAlert({
        type: 'error',
        message: err.response?.data?.detail || 'Failed to create direct ticket.'
      });
    } finally {
      setDirectTicketSubmitting(false);
    }
  };

  // 🎯 CREATE NEW ARC CONTRACT IN VAULT
  const handleCreateArcContract = async (e) => {
    e.preventDefault();
    if (!arcForm.vendor_name || !arcForm.product_description || !arcForm.unit_price || !arcForm.total_quantity) {
      return setAlert({ type: 'error', message: 'Vendor, Product Name, Fixed Unit Rate, and Contracted Quantity are required.' });
    }
    setLoading(true);
    setAlert(null);
    try {
      const formData = new FormData();
      formData.append('vendor_name', arcForm.vendor_name);
      formData.append('vendor_address', arcForm.vendor_address || '');
      formData.append('vendor_contact', arcForm.vendor_contact || '');
      formData.append('vendor_email', arcForm.vendor_email || '');
      formData.append('product_description', arcForm.product_description);
      formData.append('make_brand', arcForm.make_brand || '');
      formData.append('unit_price', parseFloat(arcForm.unit_price));
      formData.append('gst_percentage', parseFloat(arcForm.gst_percentage) || 18);
      formData.append('total_quantity', parseInt(arcForm.total_quantity));
      formData.append('valid_from', arcForm.valid_from);
      formData.append('valid_until', arcForm.valid_until);
      formData.append('payment_terms', arcForm.payment_terms || '100% against Invoice on ARC Drawdown');
      formData.append('advance_percentage', parseFloat(arcForm.advance_percentage) || 0);
      formData.append('balance_due_days', parseInt(arcForm.balance_due_days) || 0);
      formData.append('remarks', arcForm.remarks || '');
      formData.append('created_by', currentUserName);
      if (arcContractFile) formData.append('file', arcContractFile);

      const res = await axios.post(`${API_BASE_URL}/arc-contracts`, formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });

      setAlert({
        type: 'success',
        message: `Annual Rate Contract ${res.data.arc_number} created (${arcForm.total_quantity} units locked @ ₹${arcForm.unit_price}/unit)!`
      });

      setArcForm({
        vendor_name: '',
        vendor_address: '',
        vendor_contact: '',
        vendor_email: '',
        product_description: '',
        make_brand: '',
        unit_price: '',
        gst_percentage: 18,
        total_quantity: '',
        valid_from: new Date().toISOString().split('T')[0],
        valid_until: new Date(new Date().setFullYear(new Date().getFullYear() + 1)).toISOString().split('T')[0],
        payment_terms: '100% against Invoice on ARC Drawdown',
        advance_percentage: 0,
        balance_due_days: 30,
        remarks: ''
      });
      setArcContractFile(null);
      const fileEl = document.getElementById('arcFileInput');
      if (fileEl) fileEl.value = '';
      fetchArcContracts();
    } catch (err) {
      setAlert({ type: 'error', message: err.response?.data?.detail || 'Failed to register ARC contract.' });
    } finally {
      setLoading(false);
    }
  };

  // 🎯 VIEW ARC DRAWDOWN HISTORY LOGS
  const openArcDrawdownHistory = async (arc) => {
    setSelectedArcForLogs(arc);
    setArcDrawdownLogs([]);
    try {
      const res = await axios.get(`${API_BASE_URL}/arc-contracts/${arc.id}/drawdowns`);
      setArcDrawdownLogs(Array.isArray(res.data) ? res.data : []);
    } catch (err) {
      console.error("Failed to load ARC drawdown logs", err);
    }
  };

  // 🎯 OPTION A: EXECUTE DIRECT ARC DRAWDOWN FROM SOURCING HUB (SKIPS FULL PO CYCLE)
  const handleExecuteArcDrawdown = async (item) => {
    const sel = itemArcSelections[item.item_index] || {};
    if (!sel.arc_id) {
      return setAlert({ type: 'error', message: 'Please select an active ARC contract first.' });
    }
    const chosenArc = arcContracts.find(a => String(a.id) === String(sel.arc_id));
    if (!chosenArc) return;

    const reqQty = parseInt(item.quantity) || 1;
    if (reqQty > Number(chosenArc.remaining_quantity || 0)) {
      return setAlert({
        type: 'error',
        message: `Insufficient ARC balance! Requested ${reqQty}, but only ${chosenArc.remaining_quantity} left on ${chosenArc.arc_number}.`
      });
    }

    setArcSubmittingItem(item.item_index);
    setAlert(null);
    try {
      const formData = new FormData();
      formData.append('arc_id', chosenArc.id);
      formData.append('item_index', item.item_index);
      formData.append('quantity_drawn', reqQty);
      formData.append('user_name', currentUserName);
      formData.append('invoice_no', sel.invoice_no || '');
      formData.append('invoice_date', sel.invoice_date || '');
      formData.append('remarks', sel.remarks || `Fulfilled via ARC ${chosenArc.arc_number}`);
      if (sel.file) formData.append('file', sel.file);

      const res = await axios.post(
        `${API_BASE_URL}/requisitions/${selectedTicket.ticket_number}/arc-drawdown`,
        formData,
        { headers: { 'Content-Type': 'multipart/form-data' } }
      );

      setAlert({
        type: 'success',
        message: `${res.data.message || 'ARC Drawdown executed!'} Remaining Contract Balance: ${res.data.remaining_quantity} units.`
      });

      fetchArcContracts();

      if (res.data.ticket_completed_sourcing) {
        setSelectedTicket(null);
        fetchPendingSourcing();
      } else {
        openSourcingTicket(selectedTicket);
      }
    } catch (err) {
      setAlert({
        type: 'error',
        message: err.response?.data?.detail || 'Failed to execute ARC drawdown.'
      });
    } finally {
      setArcSubmittingItem(null);
    }
  };

  // 🎯 SEND PENDING MILESTONE BALANCE TO PROJECT MANAGER WITH PAYMENT HISTORY & DOCS
  const handleSendBalanceToPM = async (alertItem) => {
    const form = balancePacketForms[alertItem.po_number] || {};
    setBalancePacketSubmitting(alertItem.po_number);
    setAlert(null);
    try {
      const formData = new FormData();
      formData.append('user_name', currentUserName);
      formData.append('invoice_no', form.invoice_no || alertItem.invoice_no || '');
      formData.append('remarks', form.remarks || `Pending ${alertItem.remaining_pct || 50}% balance due on ${alertItem.due_date}. Submitted with payment history for PM clearance.`);
      if (form.file) formData.append('file', form.file);

      await axios.post(
        `${API_BASE_URL}/purchase-orders/${alertItem.po_number}/request-balance-pm-approval`,
        formData,
        { headers: { 'Content-Type': 'multipart/form-data' } }
      );

      setAlert({
        type: 'success',
        message: `Pending balance packet for ${alertItem.po_number} dispatched to Project Manager with full payment history & documents!`
      });
      setShowFiveDayPopup(false);
      fetchMilestoneBalanceAlerts();
    } catch (err) {
      setAlert({
        type: 'error',
        message: err.response?.data?.detail || 'Failed to route pending balance packet to Project Manager.'
      });
    } finally {
      setBalancePacketSubmitting(null);
    }
  };

  const handleVariableUsageDecision = async (actionDecision) => {
    if (actionDecision === 'ESCALATE' && !usageEscalateRemarks.trim()) {
      setAlert({ type: 'error', message: 'You must provide remarks to the Project Manager when escalating.' });
      return;
    }
    setLoading(true);
    try {
      await axios.put(`${API_BASE_URL}/requisitions/${selectedTicket.ticket_number}/usage-approval`, {
        user_name: currentUserName,
        user_role: currentUserRole,
        action: actionDecision,
        remarks: usageEscalateRemarks || "Purchase Executive verified and approved extra variable charges."
      });
      setAlert({ type: 'success', message: `Variable Usage processed: ${actionDecision}` });
      setSelectedTicket(null);
      fetchPendingSourcing();
    } catch (err) {
      setAlert({ type: 'error', message: "Failed to process usage approval." });
    } finally {
      setLoading(false);
    }
  };

  // 🎯 Contextual UI Settings including SUBSCRIPTION
  const getContextualUiSettings = () => {
    const category = selectedTicket?.category || selectedHistoryTicket?.category || 'GOODS';
    
    switch (category) {
      case 'VEHICLE':
        return {
          amountLabel: "Monthly Rent Rate/Vehicle",
          addressLabel: "Vehicle Deployment Site",
          addressPlaceholder: "e.g. Joda Mining Site Yard...",
          contactLabel: "Reporting Supervisor Name",
          timeLabel: "Contract Tenure",
          timePlaceholder: "e.g. 12 Months",
          remarksPlaceholder: "e.g. Diesel paid at actuals, Maintenance by contractor...",
          showDeposit: true
        };
      case 'ACCOMMODATION':
        return {
          amountLabel: "Monthly Rent Rate/Room",
          addressLabel: "Guest House Exact Address",
          addressPlaceholder: "Full location coordinates...",
          contactLabel: "Aarvi Warden Name",
          timeLabel: "Vacation Notice Period",
          timePlaceholder: "e.g. 30 Days Notice",
          remarksPlaceholder: "e.g. Water bills in owner scope, Maintenance under owner...",
          showDeposit: true
        };
      case 'SUBSCRIPTION':
        return {
          amountLabel: "Monthly / Recurring Fee",
          addressLabel: "Deployment / Access Details",
          addressPlaceholder: "e.g. Head Office / Cloud Users...",
          contactLabel: "IT Contact / Administrator",
          timeLabel: "SLA / Go-Live Time",
          timePlaceholder: "e.g. Immediate / 24 Hours",
          remarksPlaceholder: "e.g. Uptime guarantees, auto-renewal clauses...",
          showDeposit: true
        };
      default:
        return {
          amountLabel: "Unit Price (Per Item)", 
          addressLabel: "Exact Delivery Address",
          addressPlaceholder: "Destination store location details...",
          contactLabel: "Site Storekeeper Name",
          timeLabel: "Lead Time / Deadline",
          timePlaceholder: "e.g. 7 Days",
          remarksPlaceholder: "e.g. F.O.R Site delivery, Test reports required...",
          showDeposit: false
        };
    }
  };

  const ui = getContextualUiSettings();

  const handlePrintToPDF = () => {
    if (!selectedHistoryTicket) return;
    window.print();
  };

  const handleDownloadWord = async () => {
    if (!selectedHistoryTicket) return;
    try {
      const res = await axios.get(`${API_BASE_URL}/requisitions/${selectedHistoryTicket.ticket_number}/po`);
      if (res.data && res.data.po_number) {
        const downloadUrl = `${API_BASE_URL}/purchase-orders/${res.data.po_number}/download-docx`;
        const link = document.createElement('a');
        link.href = downloadUrl;
        link.setAttribute('download', `Aarvi_PO_${res.data.po_number}.docx`);
        document.body.appendChild(link);
        link.click();
        link.remove();
      }
    } catch (err) {
      console.error("Failed to generate Word document", err);
    }
  };

  const convertNumberToWords = (num) => {
    if (num === 0) return 'Zero ';
    const ones = ['', 'One ', 'Two ', 'Three ', 'Four ', 'Five ', 'Six ', 'Seven ', 'Eight ', 'Nine ', 'Ten ', 'Eleven ', 'Twelve ', 'Thirteen ', 'Fourteen ', 'Fifteen ', 'Sixteen ', 'Seventeen ', 'Eighteen ', 'Nineteen '];
    const tens = ['', '', 'Twenty ', 'Thirty ', 'Forty ', 'Fifty ', 'Sixty ', 'Seventy ', 'Eighty ', 'Ninety '];
    const convertLessThanOneThousand = (n) => {
      let str = '';
      if (n >= 100) { str += ones[Math.floor(n / 100)] + 'Hundred '; n %= 100; }
      if (n >= 20) { str += tens[Math.floor(n / 10)]; n %= 10; }
      if (n > 0) { str += ones[n]; }
      return str;
    };
    let str = '';
    const crore = Math.floor(num / 10000000); num %= 10000000;
    const lakh = Math.floor(num / 100000); num %= 100000;
    const thousand = Math.floor(num / 1000); num %= 1000;
    if (crore > 0) str += convertLessThanOneThousand(crore) + 'Crore ';
    if (lakh > 0) str += convertLessThanOneThousand(lakh) + 'Lakh ';
    if (thousand > 0) str += convertLessThanOneThousand(thousand) + 'Thousand ';
    if (num > 0) str += convertLessThanOneThousand(num);
    return str.trim() + ' Only';
  };

  const renderBrandedHeader = (docTitle, docRefPrefix) => {
    const formattedRefId = selectedHistoryTicket?.ticket_number?.split('-').pop() || '16';
    return (
      <div className="w-full text-xs text-slate-700 font-sans relative avoid-break">
        <div className="w-full bg-white relative z-10 mb-1">
          <img src={Letterhead} alt="Aarvi Encon Limited Official Letterhead" className="w-full h-auto object-contain select-none" />
        </div>
        <div className="mt-2 flex justify-between items-baseline border-t border-slate-400 pt-1 font-mono text-[11px] relative z-10" contentEditable="true">
          <span className="font-black text-slate-900">Ref: {docRefPrefix}/2026-27/{formattedRefId}</span>
          <span className="font-bold text-slate-800">Date: {new Date().toLocaleDateString('en-IN')}</span>
        </div>
        <h1 className="text-base font-black text-slate-950 tracking-wider uppercase text-center mt-2 bg-slate-100 py-1 border-y border-slate-400 relative z-10" contentEditable="true">
          {docTitle}
        </h1>
      </div>
    );
  };

  const renderOriginBadge = (originSource) => {
    if (originSource === 'Purchase Direct') {
      return (
        <span className="inline-flex items-center gap-1 text-[9px] font-black uppercase bg-emerald-100 text-emerald-800 border border-emerald-200 px-1.5 py-0.5 rounded">
          <Zap size={9} /> Purchase Direct
        </span>
      );
    }
    if (originSource === 'Manager Fast-Track') {
      return (
        <span className="inline-flex items-center gap-1 text-[9px] font-black uppercase bg-purple-100 text-purple-800 border border-purple-200 px-1.5 py-0.5 rounded">
          <Zap size={9} /> Manager Fast-Track
        </span>
      );
    }
    return null;
  };

  const primaryLine = historyPoItems[0] || {};
  const currentYear = new Date().getFullYear();
  const nextYear = currentYear + 1;
  const urgentAlerts = balanceAlerts.filter(a => Number(a.days_left) <= 5 && !a.pm_approval_requested);

  return (
    <div className="space-y-6 pb-12 sm:px-2 md:px-4 lg:px-0">
      
      {/* 🎯 DATALISTS FOR SELF LEARNING & AUTO-FILL DROPDOWNS */}
      <datalist id="dynamic-material-types">
        {dynamicMaterialTypes.map((type, idx) => <option key={idx} value={type} />)}
      </datalist>

      <datalist id="arc-vendor-master-list">
        {vendors.map(v => <option key={v.id} value={v.name} />)}
      </datalist>

      <datalist id="purchase-direct-project-codes">
        {registeredProjects.map((p, idx) => (
          <option key={idx} value={p.project_code}>
            {p.project_name}
          </option>
        ))}
      </datalist>

      {/* 🎯 5-DAY PRE-DUE MILESTONE PAYMENT ALERT POP-UP MODAL */}
      {showFiveDayPopup && urgentAlerts.length > 0 && (
        <div className="fixed inset-0 z-[110] bg-slate-900/75 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200 print:hidden">
          <div className="bg-white rounded-2xl shadow-2xl max-w-2xl w-full border-2 border-amber-400 overflow-hidden">
            <div className="bg-amber-500 p-4 text-white flex justify-between items-center">
              <div className="flex items-center gap-2.5">
                <BellRing size={20} className="animate-bounce" />
                <div>
                  <h3 className="font-black text-sm uppercase tracking-wider">Payment Clause Alert — 5-Day Balance Window!</h3>
                  <p className="text-[11px] text-amber-50 font-medium">
                    Pending milestone balance is approaching its due date (runs independent of GRN). Forward to PM for Accounts clearance.
                  </p>
                </div>
              </div>
              <button
                onClick={() => { setShowFiveDayPopup(false); setPopupDismissed(true); }}
                className="bg-white/20 hover:bg-white/30 p-1.5 rounded-full text-white"
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-5 space-y-3 max-h-[65vh] overflow-y-auto custom-scrollbar">
              {urgentAlerts.map((item) => (
                <div key={item.po_number} className="p-4 rounded-xl border border-amber-200 bg-amber-50/40 flex flex-col sm:flex-row justify-between sm:items-center gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-black text-[#2c2a57] text-sm">{item.po_number}</span>
                      <span className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-full ${Number(item.days_left) <= 0 ? 'bg-rose-600 text-white' : 'bg-amber-500 text-white'}`}>
                        {Number(item.days_left) < 0 ? `Overdue by ${Math.abs(item.days_left)}d` : `${item.days_left} Days Left`}
                      </span>
                      <span className="text-[10px] font-bold bg-white border border-slate-200 text-slate-600 px-2 py-0.5 rounded">
                        GRN Status: {item.ticket_status}
                      </span>
                    </div>
                    <p className="text-xs font-bold text-slate-800">{item.vendor_name} • {item.project_code} — {item.project_name}</p>
                    <p className="text-[11px] text-slate-600">
                      Terms: <strong>{item.payment_terms}</strong> | Advance Paid: <strong className="text-emerald-700">₹{Number(item.disbursed_amount || 0).toLocaleString('en-IN')}</strong> | Pending Balance: <strong className="text-rose-600">₹{Number(item.remaining_balance || 0).toLocaleString('en-IN')}</strong> (Due: {item.due_date})
                    </p>
                  </div>
                  <Button
                    variant="primary"
                    onClick={() => {
                      setShowFiveDayPopup(false);
                      setPopupDismissed(true);
                      switchTab('balance_alerts');
                    }}
                    className="bg-[#2c2a57] hover:bg-slate-800 text-xs py-2 px-4 shrink-0"
                  >
                    Review & Send to PM
                  </Button>
                </div>
              ))}
            </div>

            <div className="p-4 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <Button variant="ghost" onClick={() => { setShowFiveDayPopup(false); setPopupDismissed(true); }} className="text-xs">
                Remind Later
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  setShowFiveDayPopup(false);
                  setPopupDismissed(true);
                  switchTab('balance_alerts');
                }}
                className="bg-amber-500 hover:bg-amber-600 text-xs"
              >
                Open Milestone Balance Queue ({urgentAlerts.length})
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* 🎯 UNIVERSAL IN-APP DOCUMENT PREVIEW MODAL */}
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

      {/* 🎯 ARC DRAWDOWN AUDIT MODAL */}
      {selectedArcForLogs && (
        <div
          className="fixed inset-0 z-[100] bg-slate-900/70 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200 print:hidden"
          onClick={() => setSelectedArcForLogs(null)}
        >
          <div
            className="bg-white rounded-2xl shadow-2xl max-w-2xl w-full border border-slate-200 overflow-hidden max-h-[85vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-[#2c2a57] p-4 text-white flex justify-between items-center">
              <div className="flex items-center gap-2">
                <History size={18} className="text-emerald-400" />
                <div>
                  <h3 className="font-extrabold text-sm uppercase tracking-wider">{selectedArcForLogs.arc_number} — Drawdown History</h3>
                  <p className="text-[11px] text-slate-300">{selectedArcForLogs.product_description} • {selectedArcForLogs.vendor_name}</p>
                </div>
              </div>
              <button onClick={() => setSelectedArcForLogs(null)} className="text-slate-300 hover:text-white bg-white/10 p-1.5 rounded-full">
                <X size={16} />
              </button>
            </div>

            <div className="p-5 overflow-y-auto custom-scrollbar space-y-3 flex-1">
              <div className="grid grid-cols-3 gap-3 bg-slate-50 p-3 rounded-xl border border-slate-200 text-center">
                <div>
                  <span className="text-[10px] font-bold text-slate-400 uppercase block">Contracted Pool</span>
                  <span className="font-mono font-black text-slate-800 text-sm">{selectedArcForLogs.total_quantity} Units</span>
                </div>
                <div>
                  <span className="text-[10px] font-bold text-slate-400 uppercase block">Used / Drawn</span>
                  <span className="font-mono font-black text-amber-600 text-sm">{selectedArcForLogs.total_quantity - selectedArcForLogs.remaining_quantity} Units</span>
                </div>
                <div>
                  <span className="text-[10px] font-bold text-slate-400 uppercase block">Remaining Balance</span>
                  <span className="font-mono font-black text-[#0b9c54] text-sm">{selectedArcForLogs.remaining_quantity} Units</span>
                </div>
              </div>

              {arcDrawdownLogs.length === 0 ? (
                <div className="p-8 text-center text-slate-400 text-xs border border-dashed border-slate-200 rounded-xl">
                  No site drawdowns recorded against this ARC yet.
                </div>
              ) : (
                arcDrawdownLogs.map((log, i) => (
                  <div key={i} className="p-3 bg-white border border-slate-200 rounded-xl flex justify-between items-center text-xs">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-black text-[#2c2a57]">{log.po_number || log.ticket_number}</span>
                        <span className="text-[10px] font-bold bg-indigo-50 text-indigo-700 px-2 py-0.5 rounded">{log.project_code} — {log.project_name}</span>
                      </div>
                      <p className="text-[11px] text-slate-500 mt-1">
                        By {log.created_by} on {log.created_at} {log.invoice_no ? `• Inv: ${log.invoice_no}` : ''}
                      </p>
                    </div>
                    <div className="text-right">
                      <span className="font-mono font-black text-rose-600 block">-{log.quantity_drawn} Units</span>
                      <span className="font-mono text-[10px] text-slate-500">Bal: {log.balance_after}</span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* ISOLATED STYLES FOR PDF PRINT */}
      <style>{`
        @media print {
          @page {
            size: A4 portrait;
            margin: 0mm; 
          }
          *, *::before, *::after {
            overflow: visible !important;
            position: static !important;
          }
          html, body {
            background: #ffffff !important;
            margin: 0 !important;
            padding: 0 !important;
            -webkit-print-color-adjust: exact;
            print-color-adjust: exact;
          }
          body * {
            visibility: hidden;
          }
          #printable-po, #printable-po * {
            visibility: visible;
          }
          #printable-po {
            position: absolute !important;
            left: 0 !important;
            top: 0 !important;
            width: 210mm !important; 
            max-width: 210mm !important;
            padding: 15mm !important; 
            margin: 0 !important;
            border: none !important;
            box-shadow: none !important;
            box-sizing: border-box !important;
          }
          table {
            width: 100% !important;
            table-layout: fixed !important;
          }
          th, td, p {
            overflow-wrap: break-word !important;
            word-wrap: break-word !important;
          }
          .print\\:hidden, .seal-footer {
            display: none !important;
          }
          .avoid-break {
            page-break-inside: avoid !important;
            break-inside: avoid !important;
          }
          tr {
            page-break-inside: avoid !important;
            break-inside: avoid !important;
          }
        }
      `}</style>

      {/* HEADER TABS */}
      <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center border-b border-slate-200 pb-5 gap-4 print:hidden">
        <div>
          <h1 className="text-xl md:text-2xl font-extrabold text-[#2c2a57] tracking-tight">Procurement Sourcing Hub</h1>
          <p className="text-xs md:text-sm text-slate-500 font-medium mt-1">Raise direct Purchase tickets, manage ARC drawdowns, milestone clauses, and supplier bids</p>
        </div>
        
        <div className="w-full lg:w-auto overflow-x-auto pb-1 lg:pb-0">
          <div className="flex gap-1.5 bg-slate-100 p-1.5 rounded-xl border border-slate-200 w-max min-w-full">
            <Button variant={activeTab === 'sourcing' ? 'primary' : 'ghost'} onClick={() => switchTab('sourcing')} className="text-[11px] md:text-xs py-2 px-3 flex-1 whitespace-nowrap">
              <ShoppingCart size={14} className="mr-1.5 inline" /> <span>Sourcing Inbox ({sourcingTickets.length})</span>
            </Button>

            <Button variant={activeTab === 'direct_ticket' ? 'primary' : 'ghost'} onClick={() => switchTab('direct_ticket')} className="text-[11px] md:text-xs py-2 px-3 flex-1 whitespace-nowrap">
              <Zap size={14} className="mr-1.5 inline" /> <span>Raise Direct Ticket</span>
            </Button>

            <Button variant={activeTab === 'arc_vault' ? 'primary' : 'ghost'} onClick={() => switchTab('arc_vault')} className="text-[11px] md:text-xs py-2 px-3 flex-1 whitespace-nowrap">
              <Layers size={14} className="mr-1.5 inline" /> <span>ARC Contract Vault ({activeValidArcs.length})</span>
            </Button>

            <Button variant={activeTab === 'balance_alerts' ? 'primary' : 'ghost'} onClick={() => switchTab('balance_alerts')} className="text-[11px] md:text-xs py-2 px-3 flex-1 whitespace-nowrap">
              <BellRing size={14} className="mr-1.5 inline" />
              <span>
                Milestone Due Alerts
                {balanceAlerts.length > 0 && (
                  <span className={`ml-1.5 px-1.5 py-0.5 rounded-full text-[9px] text-white ${urgentAlerts.length > 0 ? 'bg-rose-600 animate-pulse' : 'bg-amber-500'}`}>
                    {balanceAlerts.length}
                  </span>
                )}
              </span>
            </Button>

            <Button variant={activeTab === 'history' ? 'primary' : 'ghost'} onClick={() => switchTab('history')} className="text-[11px] md:text-xs py-2 px-3 flex-1 whitespace-nowrap">
              <FileCheck size={14} className="mr-1.5 inline" /> <span>Processing Ledger</span>
            </Button>
          </div>
        </div>
      </div>

      {alert && (
        <div className={`p-4 rounded-xl flex items-center space-x-3 border shadow-sm ${alert.type === 'success' ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-rose-50 border-rose-200 text-rose-800'} print:hidden`}>
          {alert.type === 'success' ? <CheckCircle2 size={18} className="flex-shrink-0" /> : <AlertCircle size={18} className="flex-shrink-0" />}
          <span className="font-semibold text-xs md:text-sm">{alert.message}</span>
        </div>
      )}

      {/* ============================================================== */}
      {/* 🎯 UPDATE #3 VIEW: RAISE DIRECT TICKET BY PURCHASE             */}
      {/* ============================================================== */}
      {activeTab === 'direct_ticket' && (
        <div className="max-w-5xl space-y-6 animate-in fade-in duration-300 print:hidden">
          <Card className="overflow-hidden border-slate-200 shadow-sm bg-white">
            <div className="bg-[#2c2a57] p-4 sm:p-5 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="bg-emerald-500/20 p-2.5 rounded-xl text-emerald-400 shrink-0">
                  <Zap size={20} />
                </div>
                <div>
                  <h2 className="font-extrabold text-sm sm:text-base uppercase tracking-wider">Raise Direct Procurement Ticket (Origin: Purchase Direct)</h2>
                  <p className="text-[11px] text-slate-300 mt-0.5">
                    Create a requisition directly from the Purchase Desk without waiting on Site Coordinator vetting. Mandatory PM commercial governance stays enforced.
                  </p>
                </div>
              </div>
              <span className="text-[10px] font-black uppercase bg-emerald-500 text-white px-2.5 py-1 rounded-full shrink-0 w-max">
                Fast-Tracks to Sourcing Inbox
              </span>
            </div>

            <form onSubmit={handleCreateDirectTicketSubmit} className="p-5 sm:p-6 space-y-6">
              {/* PROJECT, CATEGORY & PM ROUTING */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 bg-slate-50 p-4 rounded-xl border border-slate-200">
                <div>
                  <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">Project Code *</label>
                  <input
                    list="purchase-direct-project-codes"
                    required
                    value={directForm.project_code}
                    onChange={(e) => handleDirectProjectCodeChange(e.target.value)}
                    placeholder="Select existing or type code..."
                    className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-xs font-bold text-[#2c2a57] outline-none focus:border-[#2c2a57]"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">Project Name *</label>
                  <input
                    type="text"
                    required
                    value={directForm.project_name}
                    onChange={(e) => setDirectForm(prev => ({ ...prev, project_name: e.target.value }))}
                    placeholder="Auto-fills or enter project site name..."
                    className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-xs font-semibold text-slate-800 outline-none focus:border-[#2c2a57]"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">Procurement Category *</label>
                  <select
                    value={directForm.category}
                    onChange={(e) => setDirectForm(prev => ({ ...prev, category: e.target.value }))}
                    className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-xs font-bold text-slate-800 outline-none focus:border-[#2c2a57]"
                  >
                    <option value="GOODS">GOODS — Materials & Safety Gear</option>
                    <option value="VEHICLE">VEHICLE — Monthly Rental / Fleet</option>
                    <option value="ACCOMMODATION">ACCOMMODATION — Guest House Lease</option>
                    <option value="FOOD">FOOD — Catering & Mess Supply</option>
                    <option value="SUBSCRIPTION">SUBSCRIPTION — Software & IT</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-[#0b9c54] uppercase mb-1">Assigned Project Manager (Mandatory) *</label>
                  <select
                    required
                    value={directForm.assigned_project_manager_id}
                    onChange={(e) => setDirectForm(prev => ({ ...prev, assigned_project_manager_id: e.target.value }))}
                    className="w-full bg-emerald-50/50 border border-emerald-300 rounded-lg px-3 py-2 text-xs font-bold text-emerald-950 outline-none focus:border-[#0b9c54]"
                  >
                    <option value="">-- Select Project Manager --</option>
                    {projectManagers.map(pm => (
                      <option key={pm.id} value={pm.id}>
                        {pm.name} ({pm.empcode || pm.email})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Site Manager Reference (Optional)</label>
                  <select
                    value={directForm.assigned_site_manager_id}
                    onChange={(e) => setDirectForm(prev => ({ ...prev, assigned_site_manager_id: e.target.value }))}
                    className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-xs font-semibold text-slate-700 outline-none focus:border-[#2c2a57]"
                  >
                    <option value="">-- None / Direct Head Office --</option>
                    {siteManagers.map(sm => (
                      <option key={sm.id} value={sm.id}>
                        {sm.name} ({sm.empcode || sm.email})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Initiation Remarks / Reference</label>
                  <input
                    type="text"
                    value={directForm.remarks}
                    onChange={(e) => setDirectForm(prev => ({ ...prev, remarks: e.target.value }))}
                    placeholder="e.g. Urgent verbal call-off from PM..."
                    className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-xs text-slate-800 outline-none focus:border-[#2c2a57]"
                  />
                </div>
              </div>

              {/* LINE ITEMS BUILDER */}
              <div className="space-y-3">
                <div className="flex justify-between items-center border-b border-slate-200 pb-2">
                  <span className="text-xs font-black uppercase text-[#2c2a57] tracking-wider">
                    Line Items Specification ({directItems.length})
                  </span>
                  <button
                    type="button"
                    onClick={handleAddDirectItemRow}
                    className="text-xs font-bold text-[#0b9c54] bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 px-3 py-1.5 rounded-lg flex items-center gap-1 transition-colors cursor-pointer"
                  >
                    <Plus size={14} /> Add Item Row
                  </button>
                </div>

                <div className="space-y-3">
                  {directItems.map((row, idx) => (
                    <div key={idx} className="p-4 rounded-xl border border-slate-200 bg-slate-50/50 space-y-3 relative">
                      <div className="flex justify-between items-center">
                        <span className="text-[10px] font-black uppercase bg-[#2c2a57] text-white px-2 py-0.5 rounded font-mono">
                          Item #{idx + 1}
                        </span>
                        {directItems.length > 1 && (
                          <button
                            type="button"
                            onClick={() => handleRemoveDirectItemRow(idx)}
                            className="text-slate-400 hover:text-rose-600 p-1 transition-colors"
                          >
                            <Trash2 size={14} />
                          </button>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                        <div className="sm:col-span-5">
                          <label className="block text-[9px] font-bold text-slate-500 uppercase mb-1">Item / Service Description *</label>
                          <input
                            type="text"
                            required
                            value={row.product_description}
                            onChange={(e) => handleDirectItemChange(idx, 'product_description', e.target.value)}
                            placeholder="e.g. Safety Helmet / Bolero Camper / Laptop..."
                            className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-xs font-semibold text-slate-800 outline-none focus:border-[#2c2a57]"
                          />
                        </div>

                        <div className="sm:col-span-3">
                          <label className="block text-[9px] font-bold text-slate-500 uppercase mb-1">Make / Brand / Spec</label>
                          <input
                            type="text"
                            value={row.make_brand}
                            onChange={(e) => handleDirectItemChange(idx, 'make_brand', e.target.value)}
                            placeholder="e.g. Karam PN501 / Dell"
                            className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-xs text-slate-800 outline-none focus:border-[#2c2a57]"
                          />
                        </div>

                        <div className="sm:col-span-2">
                          <label className="block text-[9px] font-bold text-slate-500 uppercase mb-1">Qty *</label>
                          <input
                            type="number"
                            min="1"
                            required
                            value={row.quantity}
                            onChange={(e) => handleDirectItemChange(idx, 'quantity', e.target.value)}
                            className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-xs font-black text-center text-slate-900 outline-none focus:border-[#2c2a57]"
                          />
                        </div>

                        <div className="sm:col-span-2">
                          <label className="block text-[9px] font-bold text-slate-500 uppercase mb-1">Type</label>
                          <input
                            list="dynamic-material-types"
                            value={row.item_type}
                            onChange={(e) => handleDirectItemChange(idx, 'item_type', e.target.value)}
                            placeholder="Consumable"
                            className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-2 text-xs font-bold text-slate-700 outline-none focus:border-[#2c2a57]"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center pt-1">
                        <div className="sm:col-span-8">
                          <label className="block text-[9px] font-bold text-slate-500 uppercase mb-1">Purpose / Site Justification</label>
                          <input
                            type="text"
                            value={row.purpose}
                            onChange={(e) => handleDirectItemChange(idx, 'purpose', e.target.value)}
                            placeholder="e.g. Urgent mobilization requirement..."
                            className="w-full bg-white border border-slate-300 rounded-lg px-3 py-1.5 text-xs text-slate-700 outline-none focus:border-[#2c2a57]"
                          />
                        </div>

                        <div className="sm:col-span-4 pt-3 sm:pt-4">
                          <label className="flex items-center justify-between bg-amber-50/70 border border-amber-200 px-3 py-1.5 rounded-lg cursor-pointer">
                            <span className="text-[10px] font-black uppercase text-amber-900">Client Reimbursable?</span>
                            <input
                              type="checkbox"
                              checked={!!row.is_reimbursable}
                              onChange={(e) => handleDirectItemChange(idx, 'is_reimbursable', e.target.checked)}
                              className="h-4 w-4 accent-[#0b9c54] cursor-pointer"
                            />
                          </label>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="pt-4 border-t border-slate-200 flex flex-col sm:flex-row justify-between sm:items-center gap-3">
                <p className="text-[11px] text-slate-500 font-medium">
                  Origin will be permanently stamped as <strong className="text-emerald-700">Purchase Direct ({currentUserName})</strong> and opened immediately in Sourcing Inbox.
                </p>
                <Button
                  type="submit"
                  variant="success"
                  disabled={directTicketSubmitting}
                  className="bg-[#0b9c54] hover:bg-emerald-600 text-xs py-2.5 px-6 shadow-sm w-full sm:w-auto"
                >
                  <Zap size={14} className="mr-1.5 inline" />
                  {directTicketSubmitting ? 'Creating Direct Ticket...' : 'Create Ticket & Open in Sourcing'}
                </Button>
              </div>
            </form>
          </Card>
        </div>
      )}

      {/* ============================================================== */}
      {/* VIEW A: ACTIVE SOURCING INBOX (WITH OPTION A ARC DRAWDOWN)      */}
      {/* ============================================================== */}
      {activeTab === 'sourcing' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 max-w-[1500px]">
          
          {/* TICKETS LIST */}
          <div className="xl:col-span-4 space-y-3">
            <div className="flex justify-between items-center px-1">
              <h2 className="text-[10px] md:text-xs font-bold text-slate-400 uppercase tracking-widest">Awaiting Bids & Verification</h2>
              <button
                type="button"
                onClick={() => switchTab('direct_ticket')}
                className="text-[10px] font-black text-[#0b9c54] hover:underline flex items-center gap-1 cursor-pointer"
              >
                <Plus size={12} /> Direct Ticket
              </button>
            </div>
            {sourcingTickets.length === 0 ? (
              <Card className="p-6 text-center text-slate-400 border-dashed border-2 text-sm bg-white">Queue cleared.</Card>
            ) : (
              sourcingTickets.map((t) => {
                const isUsageIntercept = t.status === "Extra Usage - Pending Purchase";
                
                return (
                  <div key={t.ticket_number} onClick={() => openSourcingTicket(t)} className={`p-4 rounded-xl border transition-all cursor-pointer block ${selectedTicket?.ticket_number === t.ticket_number ? 'bg-indigo-50/40 border-[#2c2a57] shadow-xs' : 'bg-white border-slate-200 hover:border-slate-300 hover:shadow-3xs'} ${isUsageIntercept ? 'border-l-4 border-l-amber-500' : ''}`}>
                    <div className="flex justify-between items-center mb-1.5 gap-2">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-mono text-[#2c2a57] font-black text-xs md:text-sm">{t.ticket_number}</span>
                        {renderOriginBadge(t.origin_source)}
                      </div>
                      <span className={`text-[9px] font-black px-2 py-0.5 rounded uppercase shrink-0 ${t.category === 'GOODS' ? 'bg-blue-100 text-blue-700' : t.category === 'VEHICLE' ? 'bg-amber-100 text-amber-700' : 'bg-purple-100 text-purple-700'}`}>{t.category}</span>
                    </div>
                    <p className="text-[11px] md:text-xs font-semibold text-slate-600 truncate">{t.project_code} — {t.project_name}</p>
                    {t.project_manager && (
                      <p className="text-[10px] text-slate-400 font-mono mt-0.5 mb-2">PM: {t.project_manager}</p>
                    )}
                    
                    <div className="mt-2">
                      {isUsageIntercept ? (
                        <span className="text-[10px] font-black text-amber-700 bg-amber-50 border border-amber-200 px-2 py-1 rounded-md flex items-center gap-1.5 w-max shadow-3xs">
                          <AlertTriangle size={12}/> Variable Usage Verification
                        </span>
                      ) : (
                        <StatusBadge status={t.status} />
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
          
          {/* TICKET DETAIL VIEW */}
          <div id="sourcing-detail-view" className="xl:col-span-8 scroll-mt-24">
            {selectedTicket ? (
              <div className="space-y-6 animate-in fade-in duration-300">
                
                {/* 🎯 INTERCEPTED EXTRA USAGE REVIEW MODAL VIEW */}
                {selectedTicket.status === "Extra Usage - Pending Purchase" ? (
                  <Card className="p-6 bg-white border-amber-200 shadow-sm border-t-4 border-t-amber-500">
                    <div className="flex items-center space-x-3 border-b border-slate-100 pb-4 mb-4">
                      <div className="bg-amber-50 p-2.5 rounded-lg text-amber-600 shrink-0"><AlertTriangle size={24} /></div>
                      <div>
                        <h2 className="font-black text-amber-800 text-sm md:text-base uppercase tracking-wider">Verify Extra Variable Usage</h2>
                        <p className="text-[11px] md:text-xs text-slate-500 font-mono mt-0.5">Ticket {selectedTicket.ticket_number} • Coordinator flagged extra usage on {selectedTicket.category}</p>
                      </div>
                    </div>
                    {historyLogs.find(l => l.action_taken === "Variable Usage Logged - Pending Verification") && (
                      <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 text-sm space-y-2 mb-6">
                        <p className="font-bold text-slate-800">Coordinator Log details:</p>
                        <p className="font-mono text-indigo-700 bg-indigo-50 p-2 rounded border border-indigo-100 font-bold">
                          {historyLogs.find(l => l.action_taken === "Variable Usage Logged - Pending Verification").remarks}
                        </p>
                      </div>
                    )}
                    <div className="space-y-4">
                      <div className="w-full">
                        <label className="block text-[9px] md:text-[10px] font-bold text-slate-500 uppercase mb-1">Purchase Remark / Justification (Mandatory if Escalating)</label>
                        <input 
                          type="text" 
                          value={usageEscalateRemarks} 
                          onChange={e => setUsageEscalateRemarks(e.target.value)} 
                          placeholder="e.g. Fuel prices spiked, logs verified..." 
                          className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-xs outline-none focus:border-indigo-500 focus:ring-1 transition-all"
                        />
                      </div>
                      
                      <div className="flex flex-col sm:flex-row gap-3 pt-2">
                        <Button 
                          variant="primary" 
                          onClick={() => handleVariableUsageDecision("APPROVE")} 
                          disabled={loading} 
                          className="w-full bg-[#0b9c54] hover:bg-emerald-600 shadow-sm"
                        >
                          <Check size={16} className="mr-1.5" /> Approve & Push to Accounts
                        </Button>
                        <Button 
                          variant="danger" 
                          onClick={() => handleVariableUsageDecision("ESCALATE")} 
                          disabled={loading} 
                          className="w-full shadow-sm"
                        >
                          <ShieldAlert size={16} className="mr-1.5" /> Escalate to Project Manager
                        </Button>
                      </div>
                    </div>
                  </Card>
                ) : (
                  <>
                    <Card className="p-4 bg-slate-50 border-slate-200 flex flex-col sm:flex-row justify-between sm:items-center gap-3">
                      <div className="flex items-center space-x-3">
                        <div className="bg-indigo-900/10 p-2.5 rounded-lg text-[#2c2a57] shrink-0"><ShoppingCart size={18} /></div>
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <h2 className="font-bold text-[#2c2a57] text-xs md:text-sm uppercase tracking-wider">{selectedTicket.category} Sourcing Specification Terminal</h2>
                            {renderOriginBadge(selectedTicket.origin_source)}
                          </div>
                          <p className="text-[10px] md:text-xs text-slate-500 font-mono mt-0.5">
                            {selectedTicket.ticket_number} • {selectedTicket.project_code} — {selectedTicket.project_name}
                            {selectedTicket.project_manager ? ` • PM: ${selectedTicket.project_manager}` : ''}
                          </p>
                        </div>
                      </div>
                      <Button variant="success" onClick={handlePushToManagement} disabled={loading} className="text-xs py-2 shadow-sm w-full sm:w-auto">
                        <Send size={14} className="mr-1.5 inline" /> <span>Submit Standard Bid Matrix</span>
                      </Button>
                    </Card>
                    
                    <div className="space-y-5">
                      {items.map((item) => {
                        const arcSel = itemArcSelections[item.item_index] || {};
                        const selectedArcObj = activeValidArcs.find(a => String(a.id) === String(arcSel.arc_id));
                        return (
                          <Card key={item.item_index} className="overflow-hidden border-slate-200 shadow-xs">
                            <div className="bg-slate-50 border-b border-slate-200 p-3 md:p-4 flex flex-col md:flex-row justify-between md:items-center gap-3">
                              <div>
                                <div className="flex flex-wrap items-center gap-2 mb-1.5">
                                  <span className="bg-[#2c2a57] text-white text-[10px] font-black px-2 py-0.5 rounded font-mono">Row {item.item_index}</span>
                                  
                                  {/* EDITABLE QUANTITY BADGE */}
                                  <div className="flex items-center bg-[#0b9c54]/10 border border-[#0b9c54]/20 rounded px-1.5 py-0.5">
                                    <label className="text-[9px] sm:text-[10px] text-[#0b9c54] font-bold uppercase tracking-wider mr-1.5">
                                      Procure Qty:
                                    </label>
                                    <input 
                                      type="number" 
                                      min="1"
                                      value={item.quantity} 
                                      onChange={(e) => handleItemQuantityChange(item.item_index, e.target.value)}
                                      className="w-12 sm:w-16 bg-white border border-[#0b9c54]/30 rounded text-[10px] sm:text-xs font-black text-emerald-900 text-center outline-none focus:ring-1 focus:ring-[#0b9c54] transition-all"
                                    />
                                  </div>
                                  
                                  {/* 🎯 SMART SELF-LEARNING MATERIAL TYPE DROPDOWN */}
                                  <input 
                                    list="dynamic-material-types"
                                    value={item.item_type || ''} 
                                    onChange={(e) => handleItemClassificationChange(item.item_index, e.target.value)}
                                    placeholder="Type or select..."
                                    className="text-[10px] font-bold uppercase tracking-wider px-2 py-1 rounded border outline-none bg-slate-100 text-slate-700 border-slate-300 focus:border-[#2c2a57] transition-colors w-24 sm:w-32"
                                  />
                                </div>
                                <h3 className="text-xs md:text-sm font-bold text-[#2c2a57] leading-tight mt-1">{item.product_description}</h3>
                              </div>
                            </div>

                            {/* ===================================================================== */}
                            {/* 🎯 OPTION A: DIRECT FULFILLMENT VIA ACTIVE ANNUAL RATE CONTRACT (ARC) */}
                            {/* ===================================================================== */}
                            {activeValidArcs.length > 0 && (
                              <div className="bg-emerald-50/70 border-b border-emerald-200 p-3 sm:p-4 space-y-3">
                                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                                  <div className="flex items-center gap-2">
                                    <PackageCheck size={16} className="text-[#0b9c54] shrink-0" />
                                    <span className="text-[11px] font-black uppercase tracking-wider text-emerald-900">
                                      Fast-Track: Fulfill via Active Annual Rate Contract (Skips Full PO Cycle)
                                    </span>
                                  </div>
                                  <select
                                    value={arcSel.arc_id || ''}
                                    onChange={(e) => setItemArcSelections(prev => ({
                                      ...prev,
                                      [item.item_index]: { ...(prev[item.item_index] || {}), arc_id: e.target.value }
                                    }))}
                                    className="bg-white border border-emerald-300 rounded-lg px-3 py-1.5 text-xs font-bold text-slate-800 outline-none focus:border-[#0b9c54] sm:w-96"
                                  >
                                    <option value="">-- Or Use Standard 3-Quote Sourcing Below --</option>
                                    {activeValidArcs.map(arc => (
                                      <option key={arc.id} value={arc.id}>
                                        {arc.arc_number} • {arc.product_description} ({arc.vendor_name}) — {arc.remaining_quantity}/{arc.total_quantity} Left @ ₹{arc.unit_price}
                                      </option>
                                    ))}
                                  </select>
                                </div>

                                {selectedArcObj && (
                                  <div className="bg-white border border-emerald-200 rounded-xl p-3.5 space-y-3 animate-in fade-in">
                                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs bg-slate-50 p-2.5 rounded-lg border border-slate-200">
                                      <div>
                                        <span className="text-[9px] font-bold text-slate-400 uppercase block">ARC Vendor</span>
                                        <span className="font-bold text-slate-800">{selectedArcObj.vendor_name}</span>
                                      </div>
                                      <div>
                                        <span className="text-[9px] font-bold text-slate-400 uppercase block">Fixed Unit Rate</span>
                                        <span className="font-mono font-black text-[#0b9c54]">₹{Number(selectedArcObj.unit_price).toLocaleString('en-IN')} (+{selectedArcObj.gst_percentage}% GST)</span>
                                      </div>
                                      <div>
                                        <span className="text-[9px] font-bold text-slate-400 uppercase block">Pool Deduction</span>
                                        <span className="font-mono font-black text-indigo-700">
                                          {selectedArcObj.remaining_quantity} → {Math.max(0, selectedArcObj.remaining_quantity - (parseInt(item.quantity) || 1))} Left
                                        </span>
                                      </div>
                                      <div>
                                        <span className="text-[9px] font-bold text-slate-400 uppercase block">Call-Off Net Payable</span>
                                        <span className="font-mono font-black text-slate-900">
                                          ₹{(
                                            (parseInt(item.quantity) || 1) *
                                            Number(selectedArcObj.unit_price) *
                                            (1 + Number(selectedArcObj.gst_percentage || 18) / 100)
                                          ).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                        </span>
                                      </div>
                                    </div>

                                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                                      <div>
                                        <label className="block text-[9px] font-bold text-slate-500 uppercase mb-1">Vendor Invoice No. (Optional now)</label>
                                        <input
                                          type="text"
                                          placeholder="e.g. INV-ARC-102"
                                          value={arcSel.invoice_no || ''}
                                          onChange={(e) => setItemArcSelections(prev => ({
                                            ...prev,
                                            [item.item_index]: { ...(prev[item.item_index] || {}), invoice_no: e.target.value }
                                          }))}
                                          className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs outline-none focus:border-emerald-500"
                                        />
                                      </div>
                                      <div>
                                        <label className="block text-[9px] font-bold text-slate-500 uppercase mb-1">Invoice Date</label>
                                        <input
                                          type="date"
                                          value={arcSel.invoice_date || ''}
                                          onChange={(e) => setItemArcSelections(prev => ({
                                            ...prev,
                                            [item.item_index]: { ...(prev[item.item_index] || {}), invoice_date: e.target.value }
                                          }))}
                                          className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs outline-none focus:border-emerald-500"
                                        />
                                      </div>
                                      <div>
                                        <label className="block text-[9px] font-bold text-slate-500 uppercase mb-1">Upload Vendor Invoice (PDF/Img)</label>
                                        <input
                                          type="file"
                                          accept=".pdf,.png,.jpg,.jpeg"
                                          onChange={(e) => setItemArcSelections(prev => ({
                                            ...prev,
                                            [item.item_index]: { ...(prev[item.item_index] || {}), file: e.target.files[0] }
                                          }))}
                                          className="w-full text-[10px] file:mr-2 file:py-1 file:px-2.5 file:rounded file:border-0 file:bg-emerald-50 file:text-emerald-700 file:font-bold border border-slate-300 rounded-lg p-1 bg-white"
                                        />
                                      </div>
                                    </div>

                                    <div className="flex justify-end">
                                      <Button
                                        variant="success"
                                        disabled={arcSubmittingItem === item.item_index || (parseInt(item.quantity) || 1) > selectedArcObj.remaining_quantity}
                                        onClick={() => handleExecuteArcDrawdown(item)}
                                        className="bg-[#0b9c54] hover:bg-emerald-600 text-xs py-2 px-5 shadow-sm"
                                      >
                                        <PackageCheck size={14} className="mr-1.5 inline" />
                                        {arcSubmittingItem === item.item_index
                                          ? 'Deducting from ARC...'
                                          : `Execute ARC Drawdown (-${item.quantity} Units)`}
                                      </Button>
                                    </div>
                                  </div>
                                )}
                              </div>
                            )}
                            
                            {/* STANDARD QUOTATION OPTIONS (HIDDEN WHEN ARC IS CHOSEN FOR THIS ROW) */}
                            {!selectedArcObj && (
                              <div className="p-3 sm:p-4 bg-white">
                                <div className="grid grid-cols-1 gap-4">
                                  {(quotes[item.item_index] || []).map((quote, qIdx) => (
                                    <div key={qIdx} className="bg-slate-50/50 border border-slate-200 rounded-xl p-3 sm:p-5 relative group hover:border-slate-400 transition-all">
                                      <button onClick={() => removeQuoteBox(item.item_index, qIdx)} className="absolute top-2 right-2 md:top-3 md:right-3 text-slate-400 hover:text-rose-600 transition-colors p-1"><Trash2 size={14} /></button>
                                      <h4 className="text-[9px] md:text-[10px] font-black text-slate-400 uppercase tracking-widest mb-3">Option {qIdx + 1}</h4>
                                      
                                      <div className="space-y-4">
                                        
                                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                          <div>
                                            <label className="block text-[9px] md:text-[10px] font-bold text-[#2c2a57] uppercase mb-1">Vendor Company Name</label>
                                            <input 
                                              list={`vendor-list-${item.item_index}-${qIdx}`}
                                              type="text" 
                                              value={quote.vendor_name} 
                                              onChange={(e) => {
                                                const selectedName = e.target.value;
                                                handleQuoteChange(item.item_index, qIdx, 'vendor_name', selectedName);
                                                
                                                const matchedVendor = vendors.find(v => v.name === selectedName);
                                                if (matchedVendor) {
                                                  handleQuoteChange(item.item_index, qIdx, 'vendor_address', matchedVendor.address || '');
                                                  handleQuoteChange(item.item_index, qIdx, 'vendor_contact', matchedVendor.contact_number || '');
                                                  handleQuoteChange(item.item_index, qIdx, 'vendor_email', matchedVendor.email || '');
                                                }
                                              }} 
                                              placeholder="Type to search or enter new..." 
                                              className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-[11px] md:text-xs outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 transition-all" 
                                            />
                                            <datalist id={`vendor-list-${item.item_index}-${qIdx}`}>
                                              {vendors.map(v => <option key={v.id} value={v.name} />)}
                                            </datalist>
                                          </div>
                                          <div>
                                            <label className="block text-[9px] md:text-[10px] font-bold text-[#2c2a57] uppercase mb-1">Vendor Office Address</label>
                                            <input type="text" value={quote.vendor_address} onChange={(e) => handleQuoteChange(item.item_index, qIdx, 'vendor_address', e.target.value)} placeholder="Full operating address..." className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-[11px] md:text-xs outline-none focus:border-indigo-500 focus:ring-1 transition-all" />
                                          </div>
                                        </div>
                                        
                                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                                          <div>
                                            <label className="block text-[9px] md:text-[10px] font-bold text-[#2c2a57] uppercase mb-1">Vendor Phone/Cell</label>
                                            <input type="text" value={quote.vendor_contact} onChange={(e) => handleQuoteChange(item.item_index, qIdx, 'vendor_contact', e.target.value)} placeholder="+91-987..." className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-[11px] md:text-xs outline-none focus:border-indigo-500 focus:ring-1 transition-all" />
                                          </div>
                                          <div>
                                            <label className="block text-[9px] md:text-[10px] font-bold text-[#2c2a57] uppercase mb-1">Vendor Email ID</label>
                                            <input type="email" value={quote.vendor_email} onChange={(e) => handleQuoteChange(item.item_index, qIdx, 'vendor_email', e.target.value)} placeholder="sales@vendor.com" className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-[11px] md:text-xs outline-none focus:border-indigo-500 focus:ring-1 transition-all" />
                                          </div>
                                          <div>
                                            <label className="block text-[9px] md:text-[10px] font-bold text-[#0b9c54] uppercase mb-1">{ui.amountLabel} *</label>
                                            <input 
                                              type="number" 
                                              value={quote.unit_price} 
                                              onChange={(e) => handleAmountChange(item.item_index, qIdx, e.target.value, quote.gst_percentage, item.quantity)} 
                                              placeholder="0.00" 
                                              className="w-full bg-emerald-50 border border-emerald-300 rounded-lg px-3 py-2 text-[11px] md:text-xs font-bold text-emerald-900 outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 transition-all" 
                                            />
                                          </div>
                                          <div>
                                            <label className="block text-[9px] md:text-[10px] font-bold text-[#2c2a57] uppercase mb-1">GST Percentage (%)</label>
                                            <input 
                                              type="number" 
                                              value={quote.gst_percentage} 
                                              onChange={(e) => handleAmountChange(item.item_index, qIdx, quote.unit_price, e.target.value, item.quantity)} 
                                              className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-[11px] md:text-xs outline-none focus:border-indigo-500 focus:ring-1 transition-all" 
                                            />
                                          </div>
                                        </div>

                                        {/* 🎯 STRUCTURED MILESTONE PAYMENT TERMS (INDEPENDENT OF GRN) */}
                                        <div className="bg-amber-50/60 border border-amber-200 rounded-xl p-3 grid grid-cols-1 sm:grid-cols-3 gap-3">
                                          <div>
                                            <label className="block text-[9px] md:text-[10px] font-bold text-amber-800 uppercase mb-1">Advance Payment (%)</label>
                                            <input
                                              type="number"
                                              min="0"
                                              max="100"
                                              placeholder="e.g. 50 (for 50% Adv)"
                                              value={quote.advance_percentage ?? ''}
                                              onChange={(e) => handleMilestoneTermsChange(item.item_index, qIdx, e.target.value, quote.balance_due_days)}
                                              className="w-full bg-white border border-amber-300 rounded-lg px-3 py-1.5 text-xs font-bold text-slate-800 outline-none focus:border-amber-500"
                                            />
                                          </div>
                                          <div>
                                            <label className="block text-[9px] md:text-[10px] font-bold text-amber-800 uppercase mb-1">Balance Window (Days)</label>
                                            <input
                                              type="number"
                                              min="0"
                                              placeholder="e.g. 30 (5-day alert at Day 25)"
                                              value={quote.balance_due_days ?? ''}
                                              onChange={(e) => handleMilestoneTermsChange(item.item_index, qIdx, quote.advance_percentage, e.target.value)}
                                              className="w-full bg-white border border-amber-300 rounded-lg px-3 py-1.5 text-xs font-bold text-slate-800 outline-none focus:border-amber-500"
                                            />
                                          </div>
                                          <div>
                                            <label className="block text-[9px] md:text-[10px] font-bold text-amber-800 uppercase mb-1">Payment Clause Summary</label>
                                            <input
                                              type="text"
                                              value={quote.payment_terms || ''}
                                              onChange={(e) => handleQuoteChange(item.item_index, qIdx, 'payment_terms', e.target.value)}
                                              placeholder="e.g. 50% Advance & 50% within 30 Days"
                                              className="w-full bg-white border border-amber-300 rounded-lg px-3 py-1.5 text-xs font-semibold text-slate-800 outline-none focus:border-amber-500"
                                            />
                                          </div>
                                        </div>

                                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-dashed border-slate-200">
                                          <div>
                                            <label className="block text-[9px] md:text-[10px] font-bold text-indigo-700 uppercase mb-1">{ui.addressLabel}</label>
                                            <input type="text" value={quote.delivery_address} onChange={(e) => handleQuoteChange(item.item_index, qIdx, 'delivery_address', e.target.value)} placeholder={ui.addressPlaceholder} className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-[11px] md:text-xs outline-none focus:border-indigo-500 focus:ring-1 transition-all" />
                                          </div>
                                          <div>
                                            <label className="block text-[9px] md:text-[10px] font-bold text-indigo-700 uppercase mb-1">{ui.contactLabel}</label>
                                            <input type="text" value={quote.site_contact_person} onChange={(e) => handleQuoteChange(item.item_index, qIdx, 'site_contact_person', e.target.value)} placeholder="Personnel reference name..." className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-[11px] md:text-xs outline-none focus:border-indigo-500 focus:ring-1 transition-all" />
                                          </div>
                                          <div>
                                            <label className="block text-[9px] md:text-[10px] font-bold text-indigo-700 uppercase mb-1">Contact Phone Number</label>
                                            <input type="text" value={quote.site_contact_phone} onChange={(e) => handleQuoteChange(item.item_index, qIdx, 'site_contact_phone', e.target.value)} placeholder="+91-886..." className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-[11px] md:text-xs outline-none focus:border-indigo-500 focus:ring-1 transition-all" />
                                          </div>
                                        </div>

                                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                                          {/* 🎯 EXPLICIT SECURITY DEPOSIT AND TRIGGER DATE FIELDS */}
                                          {ui.showDeposit ? (
                                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                                              <div>
                                                <label className="block text-[9px] md:text-[10px] font-bold text-slate-500 uppercase mb-1 truncate" title="Duration in Months">Duration (Mos)</label>
                                                <input type="number" value={quote.contract_tenure_months} onChange={(e) => handleQuoteChange(item.item_index, qIdx, 'contract_tenure_months', e.target.value)} placeholder="12" className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-[11px] md:text-xs outline-none focus:border-indigo-500 focus:ring-1 transition-all" />
                                              </div>
                                              <div>
                                                <label className="block text-[9px] md:text-[10px] font-bold text-slate-500 uppercase mb-1 truncate">{ui.timeLabel}</label>
                                                <input type="text" value={quote.time_of_delivery} onChange={(e) => handleQuoteChange(item.item_index, qIdx, 'time_of_delivery', e.target.value)} placeholder={ui.timePlaceholder} className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-[11px] md:text-xs outline-none focus:border-indigo-500 focus:ring-1 transition-all" />
                                              </div>
                                              <div>
                                                <label className="block text-[9px] md:text-[10px] font-bold text-purple-700 uppercase mb-1 truncate" title="Security Deposit (Refundable)">Security Deposit</label>
                                                <input type="number" value={quote.security_deposit_amount} onChange={(e) => handleQuoteChange(item.item_index, qIdx, 'security_deposit_amount', e.target.value)} placeholder="0.00" className="w-full bg-purple-50 border border-purple-300 rounded-lg px-3 py-2 text-[11px] md:text-xs font-bold text-purple-900 outline-none focus:border-purple-500 focus:ring-1 focus:ring-purple-500 transition-all" />
                                              </div>
                                              <div>
                                                <label className="block text-[9px] md:text-[10px] font-bold text-indigo-700 uppercase mb-1 truncate" title="Monthly Billing Day">Billing Day</label>
                                                <select 
                                                  value={quote.billing_trigger_date} 
                                                  onChange={(e) => handleQuoteChange(item.item_index, qIdx, 'billing_trigger_date', e.target.value)} 
                                                  className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-[11px] md:text-xs outline-none focus:border-indigo-500 focus:ring-1 transition-all"
                                                >
                                                  {[...Array(28)].map((_, i) => (
                                                    <option key={i + 1} value={i + 1}>
                                                      {i + 1}{i + 1 === 1 ? 'st' : i + 1 === 2 ? 'nd' : i + 1 === 3 ? 'rd' : 'th'}
                                                    </option>
                                                  ))}
                                                </select>
                                              </div>
                                            </div>
                                          ) : (
                                            <div>
                                              <label className="block text-[9px] md:text-[10px] font-bold text-slate-500 uppercase mb-1">{ui.timeLabel}</label>
                                              <input type="text" value={quote.time_of_delivery} onChange={(e) => handleQuoteChange(item.item_index, qIdx, 'time_of_delivery', e.target.value)} placeholder={ui.timePlaceholder} className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-[11px] md:text-xs outline-none focus:border-indigo-500 focus:ring-1 transition-all" />
                                            </div>
                                          )}
                                          
                                          <div>
                                            <label className="block text-[9px] md:text-[10px] font-bold text-[#0b9c54] uppercase mb-1">Calculated Net Value (Incl. GST)</label>
                                            <div className="w-full bg-[#0b9c54]/10 text-emerald-900 rounded-lg px-3 py-1.5 border border-[#0b9c54]/30 flex justify-between items-center shadow-inner h-[34px] sm:h-[38px]">
                                              <span className="text-sm font-black tracking-tight">
                                                ₹{(quote.net_amount_payable || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                              </span>
                                              <span className="text-[9px] sm:text-[10px] font-bold text-emerald-700/70 font-mono hidden sm:block">
                                                (Total Base: ₹{(quote.base_total_value || 0).toLocaleString('en-IN')})
                                              </span>
                                            </div>
                                          </div>
                                        </div>

                                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                          <div>
                                            <label className="block text-[9px] md:text-[10px] font-bold text-slate-500 uppercase mb-1">Contract / Service Custom Clauses</label>
                                            <input type="text" value={quote.special_terms} onChange={(e) => handleQuoteChange(item.item_index, qIdx, 'special_terms', e.target.value)} placeholder={ui.remarksPlaceholder} className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-[11px] md:text-xs outline-none focus:border-indigo-500 focus:ring-1 transition-all" />
                                          </div>
                                          <div>
                                            <label className="block text-[9px] md:text-[10px] font-bold text-amber-600 uppercase mb-1">Quality / Technical Remarks</label>
                                            <input type="text" value={quote.quality_remarks || ''} onChange={(e) => handleQuoteChange(item.item_index, qIdx, 'quality_remarks', e.target.value)} placeholder="e.g. OEM 1-yr warranty active..." className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-[11px] md:text-xs outline-none focus:border-amber-500 focus:ring-1 transition-all" />
                                          </div>
                                        </div>

                                        {/* ATTACHMENT CONTROLLER LAYER */}
                                        <div className="grid grid-cols-1 gap-3 pt-3 border-t border-dashed border-slate-200 mt-2">
                                          <div>
                                            <label className="block text-[9px] md:text-[10px] font-bold text-indigo-600 uppercase mb-1">
                                              Attach Supplier Quotation Document (Optional)
                                            </label>
                                            <div className="flex flex-col sm:flex-row sm:items-center gap-2 bg-white p-2 border border-slate-300 rounded-lg">
                                              <input 
                                                type="file" 
                                                accept=".pdf,.doc,.docx"
                                                className="text-[10px] sm:text-xs font-medium text-slate-600 outline-none file:mr-2 file:py-1.5 file:px-3 file:rounded-md file:border-0 file:text-[9px] file:sm:text-[10px] file:font-bold file:uppercase file:bg-indigo-50 file:text-indigo-700 hover:file:bg-indigo-100 cursor-pointer w-full"
                                                onChange={async (e) => {
                                                  const selectedFile = e.target.files[0];
                                                  if (!selectedFile) return;
                                                  const formData = new FormData();
                                                  formData.append("file", selectedFile);
                                                  
                                                  try {
                                                    setAlert({ type: 'success', message: `Uploading document...` });
                                                    const res = await axios.post(
                                                      `${API_BASE_URL}/upload/quotation?ticket_number=${selectedTicket.ticket_number}&item_index=${item.item_index}&option_index=${qIdx + 1}`, 
                                                      formData, 
                                                      { headers: { 'Content-Type': 'multipart/form-data' } }
                                                    );
                                                    handleQuoteChange(item.item_index, qIdx, 'file_url', res.data.file_url);
                                                    setAlert({ type: 'success', message: `Attached successfully: ${selectedFile.name}` });
                                                  } catch (err) {
                                                    setAlert({ type: 'error', message: "Document upload execution failure." });
                                                  }
                                                }}
                                              />
                                              {quote.file_url && (
                                                <button
                                                  type="button"
                                                  onClick={() => handlePreviewFile(quote.file_url, `Quotation Document`)}
                                                  className="text-[9px] sm:text-[10px] font-black bg-emerald-50 text-emerald-700 border border-emerald-200 px-2 py-1 rounded-md shrink-0 text-center w-full sm:w-auto hover:bg-emerald-100 flex items-center gap-1 justify-center"
                                                >
                                                  ✓ VIEW ATTACHED
                                                </button>
                                              )}
                                            </div>
                                          </div>
                                        </div>
                                        
                                      </div>
                                    </div>
                                  ))}
                                  
                                  <div onClick={() => addQuoteBox(item.item_index)} className="border-2 border-dashed border-slate-300 rounded-xl bg-slate-50/50 flex flex-col items-center justify-center text-slate-500 hover:text-[#0b9c54] hover:border-[#0b9c54]/50 cursor-pointer py-4 shadow-3xs">
                                    <Plus size={18} className="mb-1" />
                                    <span className="text-[10px] sm:text-xs font-bold uppercase">Add Alternative Quote Option</span>
                                  </div>
                                </div>
                              </div>
                            )}
                          </Card>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>
            ) : (
              <div className="h-64 border border-dashed border-slate-300 rounded-xl bg-white flex flex-col items-center justify-center text-slate-400 text-sm p-6 text-center">
                <span className="text-3xl mb-2">🛒</span>
                <p>Select a worksheet folder from the pipeline stack to fulfill via ARC, append sourcing bids, or review flags.</p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ============================================================== */}
      {/* 🎯 VIEW C: ANNUAL RATE CONTRACT (ARC) VAULT                    */}
      {/* ============================================================== */}
      {activeTab === 'arc_vault' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 max-w-[1500px] animate-in fade-in duration-300">
          {/* LEFT COLUMN: REGISTER NEW ARC */}
          <div className="xl:col-span-5">
            <Card className="overflow-hidden border-slate-200 shadow-sm">
              <div className="bg-[#2c2a57] p-4 text-white flex items-center gap-2.5">
                <Layers size={18} className="text-emerald-400" />
                <div>
                  <h2 className="font-extrabold text-sm uppercase tracking-wider">Register New Annual Rate Contract (ARC)</h2>
                  <p className="text-[11px] text-slate-300">Lock fixed rates & quantity pools so site drawdowns skip PO sourcing</p>
                </div>
              </div>
              <form onSubmit={handleCreateArcContract} className="p-5 space-y-4 bg-white">
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Vendor Company Name *</label>
                  <input
                    list="arc-vendor-master-list"
                    required
                    value={arcForm.vendor_name}
                    onChange={(e) => {
                      const val = e.target.value;
                      const matched = vendors.find(v => v.name === val);
                      setArcForm(prev => ({
                        ...prev,
                        vendor_name: val,
                        vendor_address: matched?.address || prev.vendor_address,
                        vendor_contact: matched?.contact_number || prev.vendor_contact,
                        vendor_email: matched?.email || prev.vendor_email
                      }));
                    }}
                    placeholder="Select or type vendor name..."
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2 text-xs font-semibold text-slate-800 outline-none focus:bg-white focus:border-[#2c2a57]"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Input
                    label="Contracted Product / Item *"
                    required
                    value={arcForm.product_description}
                    onChange={(e) => setArcForm(prev => ({ ...prev, product_description: e.target.value }))}
                    placeholder="e.g. Safety Helmet"
                  />
                  <Input
                    label="Brand / Specification"
                    value={arcForm.make_brand}
                    onChange={(e) => setArcForm(prev => ({ ...prev, make_brand: e.target.value }))}
                    placeholder="e.g. Karam PN501"
                  />
                </div>
                <div className="grid grid-cols-3 gap-3">
                  <Input
                    label="Fixed Unit Rate (₹) *"
                    type="number"
                    step="0.01"
                    required
                    value={arcForm.unit_price}
                    onChange={(e) => setArcForm(prev => ({ ...prev, unit_price: e.target.value }))}
                    placeholder="e.g. 250"
                  />
                  <Input
                    label="GST (%)"
                    type="number"
                    value={arcForm.gst_percentage}
                    onChange={(e) => setArcForm(prev => ({ ...prev, gst_percentage: e.target.value }))}
                    placeholder="18"
                  />
                  <Input
                    label="Contracted Qty *"
                    type="number"
                    min="1"
                    required
                    value={arcForm.total_quantity}
                    onChange={(e) => setArcForm(prev => ({ ...prev, total_quantity: e.target.value }))}
                    placeholder="e.g. 500"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <Input
                    label="Valid From *"
                    type="date"
                    required
                    value={arcForm.valid_from}
                    onChange={(e) => setArcForm(prev => ({ ...prev, valid_from: e.target.value }))}
                  />
                  <Input
                    label="Valid Until *"
                    type="date"
                    required
                    value={arcForm.valid_until}
                    onChange={(e) => setArcForm(prev => ({ ...prev, valid_until: e.target.value }))}
                  />
                </div>
                <div className="grid grid-cols-2 gap-3 bg-amber-50/50 p-3 rounded-xl border border-amber-200">
                  <Input
                    label="Advance %"
                    type="number"
                    min="0"
                    max="100"
                    value={arcForm.advance_percentage}
                    onChange={(e) => {
                      const adv = e.target.value;
                      setArcForm(prev => ({
                        ...prev,
                        advance_percentage: adv,
                        payment_terms: buildStructuredPaymentTermsText(adv, prev.balance_due_days)
                      }));
                    }}
                  />
                  <Input
                    label="Balance Window (Days)"
                    type="number"
                    min="0"
                    value={arcForm.balance_due_days}
                    onChange={(e) => {
                      const days = e.target.value;
                      setArcForm(prev => ({
                        ...prev,
                        balance_due_days: days,
                        payment_terms: buildStructuredPaymentTermsText(prev.advance_percentage, days)
                      }));
                    }}
                  />
                  <div className="col-span-2">
                    <Input
                      label="Payment Clause Summary"
                      value={arcForm.payment_terms}
                      onChange={(e) => setArcForm(prev => ({ ...prev, payment_terms: e.target.value }))}
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Attach Signed ARC Agreement (PDF / Image)</label>
                  <input
                    id="arcFileInput"
                    type="file"
                    accept=".pdf,.png,.jpg,.jpeg"
                    onChange={(e) => setArcContractFile(e.target.files[0])}
                    className="w-full text-xs file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-indigo-50 file:text-indigo-700 file:font-bold border border-slate-200 rounded-xl p-1.5"
                  />
                </div>
                <Button type="submit" variant="success" disabled={loading} className="w-full py-2.5 text-xs bg-[#0b9c54] hover:bg-emerald-600 shadow-sm">
                  <Plus size={14} className="mr-1.5 inline" /> {loading ? 'Saving Contract...' : 'Save ARC to Master Vault'}
                </Button>
              </form>
            </Card>
          </div>

          {/* RIGHT COLUMN: ACTIVE ARC CONTRACTS & LIVE BALANCE POOL */}
          <div className="xl:col-span-7 space-y-4">
            <h2 className="text-xs font-bold text-slate-400 uppercase tracking-widest px-1">Registered Fixed-Rate Contracts ({arcContracts.length})</h2>
            {arcContracts.length === 0 ? (
              <Card className="p-12 text-center text-slate-400 border-dashed border-2 bg-white text-sm">
                No Annual Rate Contracts registered yet. Add your first contract (e.g., 500 Helmets for 1 year) on the left.
              </Card>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {arcContracts.map(arc => {
                  const pctLeft = arc.total_quantity > 0 ? Math.round((arc.remaining_quantity / arc.total_quantity) * 100) : 0;
                  const todayStr = new Date().toISOString().split('T')[0];
                  const isExpired = arc.valid_until && arc.valid_until < todayStr;
                  return (
                    <Card key={arc.id} className="p-4 bg-white border-slate-200 shadow-xs flex flex-col justify-between space-y-4">
                      <div>
                        <div className="flex justify-between items-start gap-2 border-b border-slate-100 pb-2.5">
                          <div>
                            <span className="font-mono font-black text-[#2c2a57] text-xs">{arc.arc_number}</span>
                            <h3 className="font-extrabold text-slate-900 text-sm mt-0.5">
                              {arc.product_description} {arc.make_brand ? `(${arc.make_brand})` : ''}
                            </h3>
                            <p className="text-[11px] font-semibold text-slate-500">{arc.vendor_name}</p>
                          </div>
                          <span className={`text-[9px] font-black uppercase px-2 py-0.5 rounded-full ${
                            isExpired ? 'bg-rose-100 text-rose-700' : arc.remaining_quantity === 0 ? 'bg-amber-100 text-amber-700' : 'bg-emerald-100 text-emerald-700'
                          }`}>
                            {isExpired ? 'Expired' : arc.remaining_quantity === 0 ? 'Exhausted' : 'Active ARC'}
                          </span>
                        </div>
                        <div className="mt-3 space-y-2">
                          <div className="flex justify-between text-xs">
                            <span className="font-bold text-slate-500">Fixed Rate:</span>
                            <span className="font-mono font-black text-[#0b9c54]">₹{Number(arc.unit_price).toLocaleString('en-IN')} + {arc.gst_percentage}% GST</span>
                          </div>
                          <div className="flex justify-between text-xs">
                            <span className="font-bold text-slate-500">Remaining Pool:</span>
                            <span className="font-mono font-black text-slate-900">{arc.remaining_quantity} / {arc.total_quantity} Units</span>
                          </div>
                          <div className="w-full bg-slate-100 h-2 rounded-full overflow-hidden">
                            <div
                              className={`h-full transition-all ${pctLeft <= 20 ? 'bg-rose-500' : 'bg-[#0b9c54]'}`}
                              style={{ width: `${pctLeft}%` }}
                            />
                          </div>
                          <p className="text-[10px] font-mono text-slate-400 flex items-center gap-1 pt-1">
                            <Calendar size={11} /> Valid: {arc.valid_from} → {arc.valid_until}
                          </p>
                        </div>
                      </div>
                      <div className="pt-2 border-t border-slate-100 flex justify-between items-center gap-2">
                        {arc.contract_file_url ? (
                          <button
                            type="button"
                            onClick={() => handlePreviewFile(arc.contract_file_url, `ARC ${arc.arc_number}`)}
                            className="text-[10px] font-bold text-indigo-600 bg-indigo-50 hover:bg-indigo-100 px-2.5 py-1.5 rounded-lg flex items-center gap-1"
                          >
                            <ExternalLink size={11} /> Contract PDF
                          </button>
                        ) : <span className="text-[10px] text-slate-400 italic">No PDF attached</span>}
                        <button
                          type="button"
                          onClick={() => openArcDrawdownHistory(arc)}
                          className="text-[10px] font-bold text-[#2c2a57] bg-slate-100 hover:bg-slate-200 px-2.5 py-1.5 rounded-lg flex items-center gap-1"
                        >
                          <History size={11} /> Drawdown Ledger
                        </button>
                      </div>
                    </Card>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ============================================================== */}
      {/* 🎯 VIEW D: MILESTONE PAYMENT DUE ALERTS & PM APPROVAL ROUTING  */}
      {/* ============================================================== */}
      {activeTab === 'balance_alerts' && (
        <div className="space-y-5 max-w-6xl animate-in fade-in duration-300">
          <div className="bg-amber-50 border border-amber-200 p-4 rounded-xl flex flex-col sm:flex-row justify-between sm:items-center gap-3">
            <div>
              <h2 className="font-black text-amber-900 text-sm md:text-base flex items-center gap-2">
                <BellRing size={18} className="text-amber-600" /> Split / Milestone Payment Balance Tracker (Runs Independent of GRN)
              </h2>
              <p className="text-xs text-amber-800 mt-0.5">
                Orders with advance paid and a day-bound balance clause appear here. Package documents + prior payment history for mandatory Project Manager approval before Accounts releases the remaining balance.
              </p>
            </div>
            <span className="text-xs font-black bg-white border border-amber-200 text-amber-900 px-3 py-1.5 rounded-lg shrink-0">
              {balanceAlerts.length} Active Milestone POs
            </span>
          </div>
          {balanceAlerts.length === 0 ? (
            <Card className="p-12 text-center text-slate-400 border-dashed border-2 bg-white text-sm">
              No pending milestone balance payments currently due or approaching deadline.
            </Card>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {balanceAlerts.map(item => {
                const isUrgent = Number(item.days_left) <= 5;
                const pForm = balancePacketForms[item.po_number] || {};
                return (
                  <Card key={item.po_number} className={`p-0 overflow-hidden bg-white shadow-sm border ${isUrgent ? 'border-rose-300' : 'border-slate-200'} flex flex-col justify-between`}>
                    <div>
                      <div className={`p-3.5 border-b flex justify-between items-center ${isUrgent ? 'bg-rose-50 border-rose-200' : 'bg-slate-50 border-slate-100'}`}>
                        <div>
                          <span className="font-mono font-black text-[#2c2a57] text-sm">{item.po_number}</span>
                          <span className="text-[10px] font-mono text-slate-400 ml-2">{item.ticket_number}</span>
                        </div>
                        <span className={`text-[10px] font-black uppercase px-2.5 py-0.5 rounded-full ${
                          item.pm_approval_requested
                            ? 'bg-indigo-100 text-indigo-700'
                            : Number(item.days_left) < 0
                            ? 'bg-rose-600 text-white'
                            : isUrgent
                            ? 'bg-amber-500 text-white'
                            : 'bg-slate-200 text-slate-700'
                        }`}>
                          {item.pm_approval_requested
                            ? 'Sent to PM for Approval'
                            : Number(item.days_left) < 0
                            ? `Overdue (${Math.abs(item.days_left)}d)`
                            : `${item.days_left} Days Left`}
                        </span>
                      </div>
                      <div className="p-4 space-y-3 text-xs">
                        <div>
                          <p className="font-black text-[#2c2a57] text-sm">{item.project_code} — {item.project_name}</p>
                          <p className="font-semibold text-slate-600 mt-0.5">Vendor: {item.vendor_name} • PM: {item.project_manager || 'Assigned PM'}</p>
                        </div>
                        <div className="grid grid-cols-3 gap-2 bg-slate-50 p-3 rounded-xl border border-slate-200">
                          <div>
                            <span className="text-[9px] font-bold text-slate-400 uppercase block">Total PO</span>
                            <span className="font-mono font-bold text-slate-800">₹{Number(item.grand_total || 0).toLocaleString('en-IN')}</span>
                          </div>
                          <div>
                            <span className="text-[9px] font-bold text-emerald-600 uppercase block">Advance Paid</span>
                            <span className="font-mono font-bold text-emerald-700">₹{Number(item.disbursed_amount || 0).toLocaleString('en-IN')}</span>
                          </div>
                          <div>
                            <span className="text-[9px] font-bold text-rose-600 uppercase block">Balance Due</span>
                            <span className="font-mono font-black text-rose-600">₹{Number(item.remaining_balance || 0).toLocaleString('en-IN')}</span>
                          </div>
                        </div>
                        <div className="bg-indigo-50/50 p-2.5 rounded-lg border border-indigo-100 space-y-1 text-[11px]">
                          <p><strong>Clause:</strong> {item.payment_terms} (Due Date: <strong>{item.due_date}</strong>)</p>
                          <p><strong>Prior Advance History:</strong> UTR {item.utr_no || 'Recorded'} on {item.payment_date || 'N/A'}</p>
                          <p><strong>Current Site / GRN Status:</strong> {item.ticket_status} *(Payment due independent of GRN)*</p>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {item.proforma_invoice_url && (
                            <button
                              type="button"
                              onClick={() => handlePreviewFile(item.proforma_invoice_url, `PI — ${item.po_number}`)}
                              className="text-[10px] font-bold text-amber-700 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded flex items-center gap-1"
                            >
                              <ExternalLink size={11} /> View PI
                            </button>
                          )}
                          {item.payment_advice_url && (
                            <button
                              type="button"
                              onClick={() => handlePreviewFile(item.payment_advice_url, `Advance Receipt — ${item.po_number}`)}
                              className="text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded flex items-center gap-1"
                            >
                              <ExternalLink size={11} /> Advance Receipt
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                    <div className="p-4 bg-slate-50 border-t border-slate-100 space-y-2.5">
                      {item.pm_approval_requested ? (
                        <div className="text-center text-xs font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 py-2 rounded-lg">
                          ✓ Awaiting Project Manager Approval before routing to Accounts
                        </div>
                      ) : (
                        <>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <input
                              type="text"
                              placeholder="Final / Balance Invoice No."
                              value={pForm.invoice_no ?? (item.tax_invoice_no || item.invoice_no || '')}
                              onChange={(e) => setBalancePacketForms(prev => ({
                                ...prev,
                                [item.po_number]: { ...(prev[item.po_number] || {}), invoice_no: e.target.value }
                              }))}
                              className="w-full text-xs px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white outline-none"
                            />
                            <input
                              type="file"
                              accept=".pdf,.png,.jpg,.jpeg"
                              onChange={(e) => setBalancePacketForms(prev => ({
                                ...prev,
                                [item.po_number]: { ...(prev[item.po_number] || {}), file: e.target.files[0] }
                              }))}
                              className="w-full text-[10px] file:mr-2 file:py-1 file:px-2 file:rounded file:border-0 file:bg-indigo-50 file:text-indigo-700 file:font-bold bg-white border border-slate-200 rounded-lg p-1"
                            />
                          </div>
                          <input
                            type="text"
                            placeholder="Notes for Project Manager (e.g. 30-day clause due in 5 days)..."
                            value={pForm.remarks || ''}
                            onChange={(e) => setBalancePacketForms(prev => ({
                              ...prev,
                              [item.po_number]: { ...(prev[item.po_number] || {}), remarks: e.target.value }
                            }))}
                            className="w-full text-xs px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white outline-none"
                          />
                          <Button
                            variant="primary"
                            disabled={balancePacketSubmitting === item.po_number}
                            onClick={() => handleSendBalanceToPM(item)}
                            className="w-full bg-[#2c2a57] hover:bg-slate-800 text-xs py-2.5 shadow-sm"
                          >
                            <Send size={13} className="mr-1.5 inline" />
                            {balancePacketSubmitting === item.po_number
                              ? 'Dispatching Packet...'
                              : 'Send Docs & Payment History to PM for Approval'}
                          </Button>
                        </>
                      )}
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ============================================================== */}
      {/* VIEW B: PURCHASE HISTORY LEDGER (DOCUMENT VIEWER)              */}
      {/* ============================================================== */}
      {activeTab === 'history' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 max-w-[1500px]">
          
          <div className="xl:col-span-4 space-y-3 print:hidden">
            <h2 className="text-[10px] md:text-xs font-bold text-slate-400 uppercase tracking-widest px-1">Quotation Processing Ledger</h2>
            {history.length === 0 ? (
              <Card className="p-6 text-center text-slate-400 border-dashed border-2 text-sm bg-white">No processed procurement runs located.</Card>
            ) : (
              history.map((ticket, i) => (
                <div key={i} onClick={() => openHistoryTicket(ticket)} className={`p-4 rounded-xl border transition-all cursor-pointer block ${selectedHistoryTicket?.ticket_number === ticket.ticket_number ? 'bg-indigo-50/40 border-[#2c2a57] shadow-xs' : 'bg-white border-slate-200 hover:border-slate-300 hover:shadow-3xs'}`}>
                  <div className="flex justify-between items-center mb-1 gap-2">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-mono text-[#2c2a57] font-black text-xs md:text-sm">{ticket.ticket_number}</span>
                      {renderOriginBadge(ticket.origin_source)}
                    </div>
                    <StatusBadge status={ticket.status} />
                  </div>
                  <div className="text-[9px] md:text-[10px] font-bold text-slate-400 bg-slate-100 px-2 py-0.5 rounded border border-slate-200 uppercase tracking-tight w-max mb-2">Cost Center: {ticket.project_code}</div>
                  <p className="text-[11px] md:text-xs font-bold text-slate-600 truncate">{ticket.project_name}</p>
                  
                  <div className="flex items-center space-x-1.5 mt-3 text-[9px] md:text-[10px] font-mono text-slate-600 bg-emerald-50/50 px-2 py-1.5 rounded-lg w-max border border-emerald-100">
                    <Clock size={12} className="text-[#0b9c54]" />
                    <span>Processed On: <strong className="text-slate-900">{ticket.action_date || "Date Unavailable"}</strong></span>
                  </div>
                </div>
              ))
            )}
          </div>

          <div id="isolated-print-wrapper" className="xl:col-span-8 print:col-span-12">
            <div id="history-detail-view" className="scroll-mt-24 space-y-6">
              
              {/* 🎯 GRN & DISCREPANCY STATUS BANNER */}
              {selectedHistoryTicket && (
                <>
                  {selectedHistoryTicket.status === 'Material Discrepancy Raised' && (
                    <Card className="p-4 bg-rose-50 border-rose-200 text-rose-900 space-y-2 shadow-xs">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center space-x-2.5">
                          <ShieldAlert size={20} className="text-rose-600 shrink-0" />
                          <h3 className="font-black text-xs md:text-sm uppercase tracking-wider">CRITICAL ALERT: Site Discrepancy Logged</h3>
                        </div>
                        <span className="text-[10px] font-black bg-rose-200 text-rose-800 px-2 py-0.5 rounded uppercase">Defect Flagged</span>
                      </div>
                      <p className="text-xs text-rose-800 leading-relaxed">
                        The site coordinator flagged a defect or missing shipment during inspection.
                      </p>
                      {historyLogs.find(l => l.action_taken.includes("CRITICAL ALERT")) && (
                        <div className="bg-white p-3 rounded-lg border border-rose-200 text-xs space-y-1 mt-2">
                          <p className="font-bold text-slate-800">Site Log: <span className="font-normal text-slate-700">{historyLogs.find(l => l.action_taken.includes("CRITICAL ALERT")).remarks}</span></p>
                          <p className="text-[10px] text-slate-400 font-mono">Logged by: {historyLogs.find(l => l.action_taken.includes("CRITICAL ALERT")).user_name} on {historyLogs.find(l => l.action_taken.includes("CRITICAL ALERT")).timestamp}</p>
                        </div>
                      )}
                    </Card>
                  )}
                  {selectedHistoryTicket.status === 'Partially Delivered' && (
                    <Card className="p-4 bg-amber-50 border-amber-200 text-amber-900 space-y-2 shadow-xs">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center space-x-2.5">
                          <Clock size={20} className="text-amber-600 shrink-0" />
                          <h3 className="font-black text-xs md:text-sm uppercase tracking-wider">Partial Delivery Logged</h3>
                        </div>
                        <span className="text-[10px] font-black bg-amber-200 text-amber-800 px-2 py-0.5 rounded uppercase">Short Delivery</span>
                      </div>
                      <p className="text-xs text-amber-800">
                        Site has received a partial quantity. Top-up / balance dispatch required.
                      </p>
                      {historyLogs.find(l => l.action_taken.includes("Partial Delivery")) && (
                        <div className="bg-white p-3 rounded-lg border border-amber-200 text-xs space-y-1 mt-2">
                          <p className="font-bold text-slate-800">Site Log: <span className="font-normal text-slate-700">{historyLogs.find(l => l.action_taken.includes("Partial Delivery")).remarks}</span></p>
                        </div>
                      )}
                    </Card>
                  )}
                  {selectedHistoryTicket.status === 'Delivered - GRN Logged' && (
                    <Card className="p-4 bg-emerald-50 border-emerald-200 text-emerald-900 flex items-center justify-between shadow-xs">
                      <div className="flex items-center space-x-2.5">
                        <CheckCircle2 size={20} className="text-emerald-600 shrink-0" />
                        <div>
                          <h3 className="font-black text-xs md:text-sm uppercase tracking-wider">100% Goods Received & Verified</h3>
                          <p className="text-xs text-emerald-700">Site coordinator confirmed clean receipt of all materials.</p>
                        </div>
                      </div>
                    </Card>
                  )}
                </>
              )}

              {selectedHistoryTicket && historyPoItems.length > 0 ? (
                <Card className="bg-white border-slate-200 shadow-sm overflow-hidden relative animate-in fade-in duration-200 print:border-none print:shadow-none">
                  
                  <div className="bg-slate-900 text-white p-4 flex flex-col sm:flex-row justify-between sm:items-center gap-3 print:hidden">
                    <div className="flex items-center space-x-2.5">
                      <Edit3 size={17} className="text-amber-400 animate-pulse" />
                      <span className="text-[10px] sm:text-xs uppercase font-bold tracking-tight text-amber-50">Live Editable Canvas • Locked Data</span>
                    </div>
                    <div className="flex gap-2 w-full sm:w-auto">
                      <button 
                        onClick={handleSaveEdits} 
                        disabled={saveLoading}
                        className="bg-amber-600 hover:bg-amber-700 text-white rounded-lg transition-all flex items-center justify-center space-x-1.5 px-3.5 py-2 text-xs font-bold shadow-xs w-full sm:w-auto"
                      >
                        <Save size={14} /> <span>{saveLoading ? "Saving..." : "Save Edits"}</span>
                      </button>
                      <button 
                        onClick={handleDownloadWord} 
                        className="bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg transition-all flex items-center justify-center space-x-1.5 px-3.5 py-2 text-xs font-bold shadow-xs w-full sm:w-auto"
                      >
                        <FileText size={14} /> <span className="hidden sm:inline">Word (.docx)</span>
                      </button>
                      
                      <button 
                        onClick={handlePrintToPDF} 
                        className="bg-[#0b9c54] hover:bg-emerald-600 text-white rounded-lg transition-all flex items-center justify-center space-x-1.5 px-3.5 py-2 text-xs font-bold shadow-xs w-full sm:w-auto"
                      >
                        <Download size={14} /> <span>Vector PDF</span>
                      </button>
                    </div>
                  </div>

                  <div className="overflow-x-auto custom-scrollbar bg-slate-200/50 p-2 sm:p-4 rounded-b-xl border-t border-slate-200 flex justify-center print:p-0 print:border-none print:bg-white">
                    <div id="printable-po" className="p-6 sm:p-8 pb-16 space-y-6 font-sans bg-white select-text relative w-full h-auto overflow-visible text-justify max-w-[800px] shadow-sm print:shadow-none print:min-w-0 print:p-0">
                      
                      {savedHtml ? (
                        <div dangerouslySetInnerHTML={{ __html: savedHtml }} />
                      ) : (
                        <>
                          {/* ========================================================= */}
                          {/* 📦 1. GOODS / MATERIALS PO */}
                          {/* ========================================================= */}
                          {selectedHistoryTicket.category === 'GOODS' && (
                            <div className="space-y-4 text-xs text-slate-800 leading-relaxed relative z-10 w-full">
                              {renderBrandedHeader("Purchase Order", `AEL/${primaryLine.vendor_name?.substring(0,6).toUpperCase()}-PO`)}
                              
                              <div className="text-sm transition-all avoid-break w-full" contentEditable="true">
                                <p className="font-bold text-slate-900 uppercase">M/s. {primaryLine.vendor_name}</p>
                                <p className="text-slate-600 leading-tight w-3/4">{primaryLine.vendor_address || "Address Not Provided"}</p>
                                <p className="text-slate-600 font-mono mt-1">Cell No.: {primaryLine.vendor_contact || "N/A"}</p>
                                <p className="text-slate-600 font-mono">EMAIL:- {primaryLine.vendor_email || "N/A"}</p>
                              </div>
                              <div contentEditable="true" className="space-y-1 avoid-break w-full">
                                <p className="font-bold text-sm text-slate-900 mt-4">Subject: Purchase Order for {primaryLine.product_description?.split(' ')[0] || 'Materials'}.</p>
                                <p className="text-xs text-slate-700 mt-2">Dear Sir,</p>
                                <p className="text-xs text-slate-700">With reference to Quotation Dated {primaryLine.contract_start_date ? new Date(primaryLine.contract_start_date).toLocaleDateString() : 'recent submission'}, and subsequent discussion, we are pleased to inform you that company has decided to place order for the supply of {primaryLine.product_description || 'goods'} with your company.</p>
                              </div>
                              <div className="avoid-break mt-4 w-full">
                                <table className="w-full text-left border-collapse border border-slate-400 table-fixed">
                                  <thead>
                                    <tr className="text-[10px] uppercase font-black bg-slate-50 border-b border-slate-400 text-slate-700">
                                      <th className="py-2 px-2 border-r border-slate-400 text-center w-[10%]">Sr.No.</th>
                                      <th className="py-2 px-2 border-r border-slate-400 w-[45%]">Description</th>
                                      <th className="py-2 px-2 border-r border-slate-400 text-center w-[15%]">QUANTITY</th>
                                      <th className="py-2 px-2 border-r border-slate-400 text-right w-[15%]">RATE UNIT</th>
                                      <th className="py-2 px-2 text-right w-[15%]">Total (Rs.)</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {historyPoItems.map((item, index) => (
                                      <tr key={index} className="border-b border-slate-300">
                                        <td className="py-2 px-2 border-r border-slate-400 text-center font-mono">0{index + 1}</td>
                                        <td className="py-2 px-2 border-r border-slate-400 font-bold text-slate-900 break-words" contentEditable="true">{item.product_description} {item.make_brand && `(${item.make_brand})`}</td>
                                        <td className="py-2 px-2 border-r border-slate-400 text-center font-mono font-bold" contentEditable="true">{item.quantity} Nos</td>
                                        <td className="py-2 px-2 border-r border-slate-400 text-right font-mono" contentEditable="true">{((item.base_total_value) / (item.quantity || 1)).toLocaleString('en-IN', {minimumFractionDigits: 2})}</td>
                                        <td className="py-2 px-2 text-right font-mono font-bold text-slate-900" contentEditable="true">{(item.base_total_value).toLocaleString('en-IN', {minimumFractionDigits: 2})}</td>
                                      </tr>
                                    ))}
                                    <tr className="border-t-2 border-slate-400 font-bold">
                                      <td colSpan="4" className="py-1.5 px-2 border-r border-slate-400 text-right">Basic Total Value</td>
                                      <td className="py-1.5 px-2 text-right font-mono text-sm" contentEditable="true">{historyPoItems.reduce((acc, curr) => acc + curr.base_total_value, 0).toLocaleString('en-IN', {minimumFractionDigits: 2})}</td>
                                    </tr>
                                    <tr className="font-bold">
                                      <td colSpan="4" className="py-1.5 px-2 border-r border-slate-400 text-right">GST Adjustment</td>
                                      <td className="py-1.5 px-2 text-right font-mono text-slate-700" contentEditable="true">{(historyPoItems.reduce((acc, curr) => acc + curr.net_amount_payable, 0) - historyPoItems.reduce((acc, curr) => acc + curr.base_total_value, 0)).toLocaleString('en-IN', {minimumFractionDigits: 2})}</td>
                                    </tr>
                                    <tr className="font-black bg-slate-100 border-t border-slate-400 text-black">
                                      <td colSpan="4" className="py-2 px-2 border-r border-slate-400 text-right uppercase text-[10px]">Net Amount Payable</td>
                                      <td className="py-2 px-2 text-right font-mono text-base" contentEditable="true">{(selectedHistoryTicket.grand_total || 0).toLocaleString('en-IN', {minimumFractionDigits: 2})}</td>
                                    </tr>
                                    <tr>
                                      <td colSpan="5" className="py-2 px-3 italic font-semibold text-slate-700 border-t border-slate-400 text-center" contentEditable="true">
                                        (Rupees {convertNumberToWords(Math.round(selectedHistoryTicket.grand_total || 0))})
                                      </td>
                                    </tr>
                                  </tbody>
                                </table>
                              </div>
                              <div className="grid grid-cols-12 gap-2 text-[11px] leading-tight text-slate-800 mt-6 avoid-break w-full" contentEditable="true">
                                <div className="col-span-1 font-bold">a)</div>
                                <div className="col-span-3 font-bold uppercase">TERMS OF PAYMENTS</div>
                                <div className="col-span-8">{primaryLine.payment_terms || "100% Payment shall be paid after receipt of material at site."}</div>
                                
                                <div className="col-span-1 font-bold">b)</div>
                                <div className="col-span-3 font-bold uppercase">DELIVERY</div>
                                <div className="col-span-8">Time is an essence of this Purchase Order. The material has to be delivered within {primaryLine.time_of_delivery || "2-3 days"} from the date of issue of PO.</div>
                                
                                <div className="col-span-1 font-bold">c)</div>
                                <div className="col-span-3 font-bold uppercase">PROJECT</div>
                                <div className="col-span-8 font-bold">{selectedHistoryTicket.project_name}</div>
                              </div>
                              <p className="font-bold text-[11px] mt-4 avoid-break w-full">Our GST Registration no.: 27AAACA3640H1Z0 (Please Confirm the GST No. Before the Preparation of Invoices.)</p>
                              
                              <div contentEditable="true" className="pt-4 text-[11px] leading-relaxed text-slate-800 space-y-3 w-full">
                                <p className="font-bold avoid-break">The placement of order is subject to the following Terms & Conditions:-</p>
                                
                                <p className="avoid-break"><strong>1. PRICE:</strong><br/>The cost of Purchase with GST as shown above is Rs. {(selectedHistoryTicket.grand_total || 0).toLocaleString('en-IN')}/- (Rupees {convertNumberToWords(Math.round(selectedHistoryTicket.grand_total || 0))}). This is a fixed-price order and no escalation is applicable.</p>
                                
                                <p className="avoid-break"><strong>2. QUALITY:</strong><br/>If the material supplied is not to the satisfaction of our engineer, then the same has to be replaced without any financial implications.</p>
                                
                                <p className="avoid-break"><strong>3. LIQUIDITY DAMAGE: (NOT APPLICABLE)</strong><br/>If the supplier fails to deliver all the above-mentioned items within 1 week from the date of PO & Liquidity damages @ 0.5% of the order value per week, subject to a maximum of 5% of the order value will be applicable.</p>
                                
                                <p className="avoid-break"><strong>4. TAXES & DUTIES:</strong><br/>Prevailing Taxes & Duties (i.e. GST) shall be as shown above.</p>
                                
                                <p className="avoid-break"><strong>5. CORRESPONDENCE:</strong><br/>All the correspondence pertaining to this order is to be made to:<br/>M/s. Aarvi Encon Ltd.<br/>B-1/603, 6th Floor, Marathon Innova, Marathon Nextgen Complex, G.K. Marg Lower Parel (W), Mumbai -400013.<br/>Tel: 022-40499999</p>
                                
                                <p className="avoid-break"><strong>6. REFERENCE:</strong><br/>Quotation Dated {primaryLine.contract_start_date ? new Date(primaryLine.contract_start_date).toLocaleDateString() : 'Recently Submitted'}.</p>
                                
                                <p className="avoid-break"><strong>7. BILLING:</strong><br/>Bill to be submitted in 2 sets. Original Bill to be submitted to Head Office Mumbai with copy of Bill to Site for Certification / Verification along with following documents:<br/>a) Tax invoice b) Delivery Challan c) P.O. Acceptance Copy.</p>
                                
                                <p className="avoid-break"><strong>8. DELIVERY ADDRESS:</strong><br/>Contract Person: {primaryLine.site_contact_person || "Site Coordinator"}, Contact No.: {primaryLine.site_contact_phone || "N/A"}.<br/><span className="font-bold uppercase">{selectedHistoryTicket.project_name}</span><br/>{primaryLine.delivery_address || "Address Pending"}</p>
                                
                                <p className="avoid-break"><strong>9. LEGAL COMPLIANCE:</strong><br/>Any disputes or differences arising between the Client and Vendor with respect to this Purchase Order and terms & conditions or any other matter connected with or incidental thereto, it should be exclusive under the arbitration and jurisdiction of the courts of Mumbai. The venue of arbitration shall be in Mumbai.</p>
                                
                                <p className="avoid-break pt-2">Please acknowledge of the duplicate of this Purchase Order as an acceptance of this Purchase Order.<br/><br/>Thanking you,<br/>Yours faithfully</p>
                              </div>
                            </div>
                          )}
                          {/* ========================================================= */}
                          {/* 🚜 2. VEHICLE RENTAL PO */}
                          {/* ========================================================= */}
                          {selectedHistoryTicket.category === 'VEHICLE' && (
                            <div className="space-y-4 text-xs text-slate-800 leading-relaxed relative z-10 w-full">
                              {renderBrandedHeader("VEHICLE RENTAL CONTRACT", `AEL/${primaryLine.vendor_name?.substring(0,6).toUpperCase()}-PO`)}
                              
                              <div className="text-sm transition-all avoid-break w-full" contentEditable="true">
                                <p className="font-bold text-slate-900">M/s. {primaryLine.vendor_name}</p>
                                <p className="text-slate-600 leading-normal w-3/4">{primaryLine.vendor_address || "Address Reference Pending"}</p>
                                <p className="text-slate-800 font-bold mt-4">Subject: Rental Contract for Hiring Vehicle for M/s. Aarvi Encon Ltd's - [{selectedHistoryTicket.project_name}]</p>
                                <p className="mt-4 text-xs text-slate-800">Dear Sir,</p>
                                <p className="text-xs mt-2">With reference to your quotation the quoted price, we are pleased to inform you that M/s. Aarvi Encon Ltd has decided to place order for Hiring Vehicle with you as per the terms & conditions mentioned in this contract.</p>
                                <p className="text-xs mt-2">Mr. {primaryLine.vendor_name} hereinafter referred to as the "Contractor" of Vehicle, and M/s. Aarvi Encon Ltd hereinafter referred to as the "Client".</p>
                              </div>
                              <p className="font-bold text-slate-900 tracking-wider text-[12px] mt-6 avoid-break w-full">Article 1</p>
                              <p className="text-xs -mt-2 avoid-break w-full">The subject of the present Contract is the vehicle owned by the Contractor having the following characteristics & providing services for the following sites as & when required:-</p>
                              
                              <div className="avoid-break mt-2 w-full">
                                <table className="w-full text-left border-collapse border border-slate-400 table-fixed">
                                  <thead>
                                    <tr className="text-[10px] font-bold bg-slate-50 border-b border-slate-400 text-slate-900">
                                      <th className="py-2 px-2 border-r border-slate-400 w-[20%]">Project Site Name</th>
                                      <th className="py-2 px-2 border-r border-slate-400 w-[25%]">Vehicle Type</th>
                                      <th className="py-2 px-2 border-r border-slate-400 text-center w-[10%]">Qty (Nos)</th>
                                      <th className="py-2 px-2 border-r border-slate-400 text-right w-[15%]">Rate/Per Month</th>
                                      <th className="py-2 px-2 text-slate-900 w-[30%]">Remarks</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {historyPoItems.map((item, idx) => (
                                      <tr key={idx} className="border-b border-slate-400">
                                        <td className="py-3 px-2 border-r border-slate-400 font-bold break-words" contentEditable="true">{selectedHistoryTicket.project_name}</td>
                                        <td className="py-3 px-2 border-r border-slate-400 font-mono text-slate-900 break-words" contentEditable="true">{item.product_description}</td>
                                        <td className="py-3 px-2 border-r border-slate-400 text-center font-mono" contentEditable="true">{item.quantity || 1}</td>
                                        <td className="py-3 px-2 border-r border-slate-400 text-right font-mono" contentEditable="true">{(item.base_total_value).toLocaleString('en-IN', {minimumFractionDigits: 2})}</td>
                                        <td className="py-3 px-2 text-slate-800 leading-tight break-words" contentEditable="true">{item.special_terms || "24 hours, 9 seaters, working in all shifts, Diesel cost will be paid at actuals, 1 Ltr for 10 km, Driver and maintenance under Contractor scope."}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                                <p className="text-[11px] font-bold text-slate-900 mt-2">GST Extra as applicable</p>
                              </div>
                              <div contentEditable="true" className="text-[11px] space-y-3 pt-4 leading-relaxed text-slate-800 outline-none rounded w-full">
                                <p className="font-bold text-[12px] avoid-break">NOTE: -</p>
                                <p className="avoid-break">1. Duty hrs shall be as per site schedule.</p>
                                <p className="avoid-break">2. Log Book will be maintained in attached prescribed form and will be signed by user for each trip.</p>
                                <p className="avoid-break">3. No charges, rent for unexpired period of contractual period of the said contract will be payable by the "client", if your services are terminated before the said specified period of your contract.</p>
                                <p className="avoid-break">4. The contract will automatically come to an end on expiry of the specified period and compensation, fees will not be payable to you by the "Client" on or after said contract period.</p>
                                <p className="avoid-break">5. In case of any emergency include medical emergency, you are request to go serve as per the situation and as per the direction of local coordinator / authorized representative.</p>
                                <p className="avoid-break">6. In case our main client call our personnel for any urgent work, you should be ready all the time with the driver & fuel with full condition.</p>
                                <p className="avoid-break">7. Any change in petrol / diesel cost & insurance / taxes & levies if any, contractor has to bear the same; "client" will not pay, until the specified contract period.</p>
                                <p className="avoid-break">8. In case of Non-availability of Vehicle / driver, The Contractor will arrange substitute driver / Vehicle in good condition on their Cost & risk.</p>
                                <p className="avoid-break">9. The Contractor will take all sorts of insurances / fitness certificate / valid driver's license / RC book related to their service to the Client and Taxes & Insurance and government's related levies if any will be paid from time to time and location to location.</p>
                                <p className="avoid-break">10. One set of all documents [including driver license] must be available in vehicle at all time & one set of all documents [including driver license] must be sent to our office, for our office records.</p>
                                <p className="avoid-break">11. Tax will be deducted as per Government rules and regulations. Also note that, necessary documents required by any tax authorities, as a contractor, you have co-operate & support and provide the documents and share the details & documents to us for our office records.</p>
                                <p className="avoid-break">12. If we found the contractor not paid the vehicle insurance / taxes & levies or any charges, as a client, we are forced to withdraw your service with immediate effect without assigning any reason, though the contract is valid.</p>
                                <p className="avoid-break">13. During the contract period, local / central government or any governmental authorities, enforce taxes & levies or change of rules & regulations, as a contractor, you have to implement the same & share the details and document to us, as a proof & for our records.</p>
                                <p className="avoid-break">14. Later, if we require more number of vehicles, within short notice, as a contractor, you have to provide the necessary support & service to the client without any interruption, on the above said terms & conditions.</p>
                                <p className="avoid-break">15. In case of vendor changes driver, due to some problem, any damages / accidents / claims to the vehicle or third party or any property / assets, either directly or indirectly. If such claim comes during the contract period / later, all the cost should be paid by the vendor only. vendor must take sole responsibility of all things in nature, during the contract period.</p>
                                <p className="avoid-break">16. Safety & security of our personnel's / authorized representative / our clients is very important & vendor takes utmost care during the said contract period. If any damages / accidents / claims to the vehicle or third party or any property / assets, either directly or indirectly. If such claim comes during the contract period / later, all the cost should be paid by the vendor only. vendor must take sole responsibility of all things in nature, during the contract period.</p>
                                
                                <div className="pt-4 avoid-break">
                                  <p className="font-bold text-[12px] underline">Article 2</p>
                                  <p className="mt-1">Duration of contract: The contract is valid from {primaryLine.contract_start_date ? new Date(primaryLine.contract_start_date).toLocaleDateString('en-GB').replace(/\//g, '.') : `01.04.${currentYear}`} to {primaryLine.contract_end_date ? new Date(primaryLine.contract_end_date).toLocaleDateString('en-GB').replace(/\//g, '.') : `31.03.${nextYear}`}. (Extendable or reducible).<br/>This contract is valid as per the client / site requirement of the Vehicles. At the end of requirement period both parties should agree on the discontinuation of the service & the rental contract stands automatically get cancelled & void. Client can give One day Notice to cancel the services.</p>
                                </div>
                                
                                <div className="pt-2 avoid-break">
                                  <p className="font-bold text-[12px] underline">Article 3</p>
                                  <p className="mt-1">The monthly rental rate shall be as above.</p>
                                </div>
                                <div className="pt-2 avoid-break">
                                  <p className="font-bold text-[12px] underline">Article 4</p>
                                  <p className="mt-1">The Contractor shall be responsible for any and all tax liabilities, either related to ownership of the vehicle or deriving from the rental contract, in accordance with the legislation of Government of India from time to time and location to location.</p>
                                </div>
                                
                                <div className="pt-2 avoid-break">
                                  <p className="font-bold text-[12px] underline">Article 5</p>
                                  <p className="mt-1">The Client shall not be responsible for any damages caused by third parties, viz., violent public demonstration, or natural disaster and any breakdown of the vehicle.<br/>The Contractor shall repair immediately, if any and all damages caused during the said contract period and the cost / replacement / stand by vehicle cost will be paid you & the services should not affect the Client business, anyway.</p>
                                </div>
                                <div className="pt-2 avoid-break">
                                  <p className="font-bold text-[12px] underline">Article 6</p>
                                  <p className="mt-1">The vehicle is to be delivered in good condition; driver and all documents related to the vehicle shall be in order.</p>
                                </div>
                                
                                <div className="pt-2 avoid-break">
                                  <p className="font-bold text-[12px] underline">Article 7</p>
                                  <p className="mt-1">The present contract shall be terminated by both parties after mutual understanding [OR]<br/>At the end of the period stated in article 2 of the present contract by decision of either party, provided written notice is given Seven days in advance.<br/>The contract shall be lawfully terminated and without any form of mutual compensation in case of conflict, looting and all episodes of unrest or all cases producing a situation in which the security of Client's mission in India will be no longer guaranteed.</p>
                                </div>
                                
                                <div className="pt-2 avoid-break">
                                  <p className="font-bold text-[12px] underline">Article 8</p>
                                  <p className="mt-1">Payment will be released after 5 days from submission of bills, after receipt of Correct Original invoice along with necessary log sheets and the same will be sent to our Mumbai office for further processing.<br/><br/><strong>BILLING:</strong><br/>Bill to be submitted in 2 sets by 7th of every month. Original Bill to be submitted to Head Office in Mumbai with copy of Bill to Site for Certification / Verification along with following documents:<br/>(a) LOG Book Certified by Site In-charge, Bills certified by site incharge<br/>(b) P.O. Acceptance Copy<br/>TDS will be deducted as per government rules and deposited.</p>
                                </div>
                                
                                <div className="pt-2 avoid-break">
                                  <p className="font-bold text-[12px] underline">Article 9</p>
                                  <p className="mt-1">Vendor's driver all the time must maintain the speed limits as per the local conditions & local government rules & regulations and he should not violate the traffic rules, if he violate such rules & regulations; client is not responsible for any damages / accidents/claims to the vehicle or third party or any property / assets, either directly or indirectly. If such claim comes during the contract period / later, all the cost should be paid by the vendor only.</p>
                                </div>
                                
                                <div className="pt-2 avoid-break">
                                  <p className="font-bold text-[12px] underline">Article 10</p>
                                  <p className="mt-1">Vendor's authorized driver [with valid driving license only permitted to drive vehicle all the time during the said contract period. If we found other than vendor's authorized driver, driving the vehicle, client is not responsible for any damages / accidents / claims to the vehicle or third party or any property/assets, either directly or indirectly. If such claim comes during the contract period / later, all the cost should be paid by the vendor only.</p>
                                </div>
                                
                                <div className="pt-2 avoid-break">
                                  <p className="font-bold text-[12px] underline">Article 11</p>
                                  <p className="mt-1">For whatsoever reason, the Company's Total Liability arising out of the said services to be rendered under this Contract/your any other actions at work place and beyond, covering death, partial or minor disability, Medical shall borne by the vendor & client is not responsible for the same.</p>
                                </div>
                                
                                <div className="pt-2 avoid-break">
                                  <p className="font-bold text-[12px] underline">Article 12</p>
                                  <p className="mt-1">Any disputes or differences arising between the Client and Contractor with respect to this contract and contract terms & conditions or any other matter connected with or incidental thereto, it should be exclusive under the arbitration and jurisdiction of the courts of Mumbai. The venue of arbitration shall be in Mumbai.</p>
                                </div>
                                
                                <div className="pt-2 avoid-break">
                                  <p className="font-bold text-[12px] underline">Article 13</p>
                                  <p className="mt-1">Service Tax / GST: Kindly submit / register with Service Tax department. Aarvi to reimburse the same at actual on producing surplus challan. In case, you are not registered, Client to return 18% which will be reimbursed on receipt of Service Tax Proof.</p>
                                </div>
                                
                                <p className="pt-6 avoid-break">Please acknowledge the duplicate copy of this letter as an acceptance of this contract.</p>
                              </div>
                            </div>
                          )}
                          {/* ========================================================= */}
                          {/* 🏢 3. GUEST HOUSE ACCOMMODATION */}
                          {/* ========================================================= */}
                          {selectedHistoryTicket.category === 'ACCOMMODATION' && (
                            <div className="space-y-4 text-xs text-slate-800 leading-relaxed relative z-10 w-full">
                              {renderBrandedHeader("GUEST HOUSE RENTAL CONTRACT", `AEL/${primaryLine.vendor_name?.split(' ')[0]?.toUpperCase() || 'GH'}-PO`)}
                              
                              <div className="text-sm transition-all avoid-break w-full" contentEditable="true">
                                <p className="font-bold text-slate-900">M/s. {primaryLine.vendor_name}</p>
                                <p className="text-slate-600 leading-normal w-3/4">{primaryLine.vendor_address || "Address Pending"}</p>
                                <p className="text-slate-800 font-bold mt-4">Subject: Rental Contract for Guest House for M/s. Aarvi Encon Ltd's - [{selectedHistoryTicket.project_name}]</p>
                                <p className="mt-4 text-xs text-slate-800">Dear Sir,</p>
                                <p className="text-xs mt-2">With reference to your quotation of the quoted price, we are pleased to inform you that M/s. Aarvi Encon Ltd has decided to place an order to rent a Guest House with you as per the terms & conditions mentioned in this contract.</p>
                                <p className="text-xs mt-2">Mr. {primaryLine.vendor_name}, hereinafter referred to as the "Contractor" of the Guest House and M/s. Aarvi Encon Ltd, hereinafter referred to as the "Client".</p>
                              </div>
                              <p className="font-bold text-slate-900 tracking-wider text-[12px] mt-6 avoid-break w-full">Article 1</p>
                              <p className="text-xs -mt-2 avoid-break w-full">The subject of the present Contract is the Guest House owned by the Contractor, having the following characteristics & providing service for the following sites as & when required:-</p>
                              
                              <div className="avoid-break mt-2 w-full">
                                <table className="w-full text-left border-collapse border border-slate-400 table-fixed">
                                  <thead>
                                    <tr className="text-[10px] font-bold bg-slate-50 border-b border-slate-400 text-slate-900">
                                      <th className="py-2 px-2 border-r border-slate-400 w-[20%]">Project Site Name</th>
                                      <th className="py-2 px-2 border-r border-slate-400 text-center w-[10%]">Qty</th>
                                      <th className="py-2 px-2 border-r border-slate-400 text-center w-[10%]">UOM</th>
                                      <th className="py-2 px-2 border-r border-slate-400 text-right w-[15%]">Rate/Month</th>
                                      <th className="py-2 px-2 border-r border-slate-400 text-right w-[15%]">Total</th>
                                      <th className="py-2 px-2 text-slate-900 w-[30%]">Remarks</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {historyPoItems.map((item, idx) => (
                                      <tr key={idx} className="border-b border-slate-400">
                                        <td className="py-3 px-2 border-r border-slate-400 font-bold break-words" contentEditable="true">{selectedHistoryTicket.project_name}</td>
                                        <td className="py-3 px-2 border-r border-slate-400 text-center font-mono" contentEditable="true">{item.quantity ? `0${item.quantity}` : "01"}</td>
                                        <td className="py-3 px-2 border-r border-slate-400 text-center font-mono" contentEditable="true">Nos</td>
                                        <td className="py-3 px-2 border-r border-slate-400 text-right font-mono" contentEditable="true">{(item.base_total_value / (item.quantity || 1)).toLocaleString('en-IN', {minimumFractionDigits: 2})}</td>
                                        <td className="py-3 px-2 border-r border-slate-400 text-right font-mono font-bold" contentEditable="true">{(item.base_total_value).toLocaleString('en-IN', {minimumFractionDigits: 2})}</td>
                                        <td className="py-3 px-2 text-slate-800 leading-tight break-words" contentEditable="true">
                                          {item.special_terms || `1) Monthly Rent Per Month: INR ${(item.base_total_value).toLocaleString('en-IN', {minimumFractionDigits: 2})}\n2) 7BHK\n3) Electricity bill for Aarvi Scope`}
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                                <p className="text-[11px] text-slate-900 mt-2 font-bold">NOTE: -<br/>1. All rooms and washrooms should be properly available and in a hygienic condition at the time of shifting candidates.</p>
                              </div>
                              <div contentEditable="true" className="text-[11px] space-y-3 pt-4 leading-relaxed text-slate-800 outline-none rounded w-full">
                                <div className="avoid-break">
                                  <p className="font-bold text-[12px] underline">Article 2</p>
                                  <p className="mt-1">Duration of contract: The contract is valid from {primaryLine.contract_start_date ? new Date(primaryLine.contract_start_date).toLocaleDateString('en-GB').replace(/\//g, '-') : `06-05-${currentYear}`} to {primaryLine.contract_end_date ? new Date(primaryLine.contract_end_date).toLocaleDateString('en-GB').replace(/\//g, '-') : `06-5-${nextYear}`} ({primaryLine.contract_tenure_months || 12} Months). (Extendable or reducible).<br/>This contract is valid as per the client/site requirement of the Guest House. At the end of the requirement period both parties should agree on the discontinuation of the service & the rental contract automatically gets canceled & void. Client & Contractor can give a day's Notice to cancel the services.</p>
                                </div>
                                
                                <div className="pt-2 avoid-break">
                                  <p className="font-bold text-[12px] underline">Article 3</p>
                                  <p className="mt-1">The monthly rental rate shall be as above, GST extra as applicable.</p>
                                </div>
                                
                                <div className="pt-2 avoid-break">
                                  <p className="font-bold text-[12px] underline">Article 4</p>
                                  <p className="mt-1">The Contractor shall be responsible for any and all tax liabilities, either related to ownership of the Guest House or deriving from the rental contract, in accordance with the legislation of the Government of India from time to time and location to location.</p>
                                </div>
                                
                                <div className="pt-2 avoid-break">
                                  <p className="font-bold text-[12px] underline">Article 5</p>
                                  <p className="mt-1">The Client shall not be responsible for any damages caused by third parties, viz., violent public demonstration, natural disaster, and any breakdown of the Guest House.<br/>The Contractor shall repair immediately any and all damages caused during the said contract period and the cost/replacement / stand-by Guest House will be paid to you & the services should not affect the Client's business, anyway.</p>
                                </div>
                                
                                <div className="pt-2 avoid-break">
                                  <p className="font-bold text-[12px] underline">Article 6</p>
                                  <p className="mt-1">The present contract shall be terminated by both parties after mutual understanding [OR]<br/>At the end of the period stated in article 2 of the present contract by decision of either party, provided written notice is given a days in advance.<br/>The contract shall be lawfully terminated and without any form of mutual compensation in case of conflict, looting, and all episodes of unrest or all cases producing a situation in which the security of the Client's mission in India will be no longer guaranteed.</p>
                                </div>
                                
                                <div className="pt-2 avoid-break">
                                  <p className="font-bold text-[12px] underline">Article 7</p>
                                  <p className="mt-1">Payment will be released by 10th of each month on submission of Original Invoice is to be submitted, along with the log sheet duly signed and stamped.<br/><br/><strong>BILLING:</strong><br/>Bill is to be submitted in 2 sets by the 7th of every month. Original Bill to be submitted to Head Office in Mumbai with a copy of Bill to Site for Certification / Verification along with following documents:<br/>(a) Register Book<br/>(b) P.O. Acceptance Copy<br/>TDS will be deducted as per government rules and deposited.</p>
                                </div>
                                
                                <div className="pt-2 avoid-break">
                                  <p className="font-bold text-[12px] underline">Article 8</p>
                                  <p className="mt-1">For whatsoever reason, the Company's Total Liability arising out of the said services to be rendered under this Contract/you're any other actions at the workplace and beyond, covering death, partial or minor disability, Medical shall be borne by the vendor & client is not responsible for the same.</p>
                                </div>
                                
                                <div className="pt-2 avoid-break">
                                  <p className="font-bold text-[12px] underline">Article 9</p>
                                  <p className="mt-1">Any disputes or differences arising between the Client and Contractor with respect to this contract and contract terms & conditions or any other matter connected with or incidental there to, it should be exclusive under the arbitration and jurisdiction of the courts of Mumbai. The venue of arbitration shall be in Mumbai.</p>
                                </div>
                                
                                <div className="pt-2 avoid-break">
                                  <p className="font-bold text-[12px] underline">Article 10</p>
                                  <p className="mt-1">Service Tax / GST: Kindly submit/register with the Service Tax department. Aarvi is to reimburse the same at the actual on producing surplus challan. In case, you are not registered, the Client is to return 18% which will be reimbursed on receipt of Service Tax Proof.</p>
                                </div>
                                
                                <p className="pt-6 avoid-break">Please acknowledge the duplicate copy of this letter as an acceptance of this contract.</p>
                              </div>
                            </div>
                          )}
                          {/* ========================================================= */}
                          {/* 🍱 4. FOOD SUPPLY PO */}
                          {/* ========================================================= */}
                          {selectedHistoryTicket.category === 'FOOD' && (
                            <div className="space-y-4 text-xs text-slate-800 leading-relaxed relative z-10 w-full">
                              {renderBrandedHeader("Purchase Order", `AEL/${primaryLine.vendor_name?.split(' ')[0]?.toUpperCase() || 'FOOD'}-PO`)}
                              
                              <div className="text-sm transition-all mt-6 avoid-break w-full" contentEditable="true">
                                <p className="font-bold text-slate-900">Mr. {primaryLine.vendor_name}</p>
                                <p className="text-slate-600 leading-normal w-3/4">{primaryLine.vendor_address || "Address Pending"}</p>
                                <p className="text-slate-800 mt-6">Dear Sir,</p>
                                <p className="text-slate-900 font-bold mt-2">Subject: Purchase Order for Food.</p>
                                <p className="text-[12px] mt-4 leading-relaxed">With reference to your Quotation, dated {primaryLine.contract_start_date ? new Date(primaryLine.contract_start_date).toLocaleDateString('en-GB').replace(/\//g, '.') : `26.05.${currentYear}`}, and the subsequent discussion with our Mr Kishor Nikam (BUSINESS DEVELOPMENT), we are pleased to inform you that M/s. Aarvi Encon Ltd has decided to place an order for the supply of Food as mentioned below:-</p>
                              </div>
                              <div className="pl-6 py-6 font-bold text-[13px] text-slate-900 space-y-4 border-l-4 border-slate-300 ml-4 my-6 avoid-break w-full" contentEditable="true">
                                {historyPoItems.map((item, idx) => (
                                  <p key={idx} className="break-words">{item.product_description} Rate Rs. {item.unit_price || item.base_total_value}/- {item.special_terms || 'per meal'}.</p>
                                ))}
                                {historyPoItems.length === 1 && (
                                   <p>Sunday Rate Rs. {historyPoItems[0].unit_price ? historyPoItems[0].unit_price + 40 : 300}/- per meal Special Dinner.</p>
                                )}
                              </div>
                              <div className="text-[12px] space-y-2 mt-4 avoid-break w-full" contentEditable="true">
                                <p><strong>Terms of payment:-</strong> {primaryLine.payment_terms || "100% payment to be made against submission of Invoices"}</p>
                                <p><strong>Project Name:</strong> {selectedHistoryTicket.project_name}</p>
                                <p><strong>Our GST Registration no.:</strong> 27AAACA3640H1Z0 (Please Confirm the GST No. Before the Preparation of Invoices.)</p>
                              </div>
                              <div className="pt-6 text-[12px] leading-relaxed text-slate-800 space-y-4 w-full" contentEditable="true">
                                <p className="font-bold underline mb-4 avoid-break">The placement of work Order is subject to the following Terms & Conditions:-</p>
                                
                                <div className="avoid-break">
                                  <p><strong>1. TAXES & DUTIES:-</strong><br/>Prevailing Taxes & Duties (i.e. GST) shall be as shown above.</p>
                                </div>
                                
                                <div className="avoid-break">
                                  <p><strong>2. CORRESPONDENCE:-</strong><br/>All the correspondence pertaining to this order is to be made to: -<br/>M/s.AarviEnconLtd.<br/>B-1/603, 6th Floor, Marathon Innova, Marathon Nextgen Complex, G.K. Marg., Lower Parel (W), Mumbai 400013.<br/>Tel: 022-40499999</p>
                                </div>
                                
                                <div className="avoid-break">
                                  <p><strong>3. BILLING:-</strong><br/>Bill to be submitted in 2 sets. Original Bill to be submitted to Head Office Mumbai with copy of Bill to Site for Certification / Verification along with following documents:<br/>A) P.O. Acceptance Copy.<br/>B) Tax Invoice</p>
                                </div>
                                
                                <div className="avoid-break">
                                  <p><strong>4. REFERENCE:-</strong><br/>Email Quotation, dated {primaryLine.contract_start_date ? new Date(primaryLine.contract_start_date).toLocaleDateString('en-GB').replace(/\//g, '.') : `26.05.${currentYear}`}.</p>
                                </div>
                                
                                <div className="avoid-break">
                                  <p><strong>5. LEGAL COMPLIANCE:-</strong><br/>Any disputes or differences arising between the Client and Vendor with respect to this Purchase Order and terms & conditions or any other matter connected with or incidental thereto, it should be exclusive under the arbitration and the jurisdiction of the courts of Mumbai. The venue of arbitration shall be in Mumbai.</p>
                                </div>
                                
                                <p className="pt-4 avoid-break">Please acknowledge of the duplicate of this Purchase Order as an acceptance of this Purchase Order.</p>
                              </div>
                            </div>
                          )}
                          {/* ========================================================= */}
                          {/* 💻 5. SUBSCRIPTION & IT WORK PO */}
                          {/* ========================================================= */}
                          {selectedHistoryTicket.category === 'SUBSCRIPTION' && (
                            <div className="space-y-4 text-xs text-slate-800 leading-relaxed relative z-10 w-full">
                              {renderBrandedHeader("IT & SOFTWARE SUBSCRIPTION AGREEMENT", `AEL/${primaryLine.vendor_name?.substring(0,6).toUpperCase()}-SUB`)}
                              
                              <div className="text-sm transition-all avoid-break w-full" contentEditable="true">
                                <p className="font-bold text-slate-900 uppercase">M/s. {primaryLine.vendor_name}</p>
                                <p className="text-slate-600 leading-tight w-3/4">{primaryLine.vendor_address || "Address Not Provided"}</p>
                                <p className="text-slate-600 font-mono mt-1">Cell No.: {primaryLine.vendor_contact || "N/A"}</p>
                                <p className="text-slate-600 font-mono">EMAIL:- {primaryLine.vendor_email || "N/A"}</p>
                              </div>
                              <div contentEditable="true" className="space-y-1 avoid-break w-full">
                                <p className="font-bold text-sm text-slate-900 mt-4">Subject: Subscription Agreement for {primaryLine.product_description?.split(' ')[0] || 'Software/IT Services'}.</p>
                                <p className="text-xs text-slate-700 mt-2">Dear Sir,</p>
                                <p className="text-xs text-slate-700">With reference to Quotation Dated {primaryLine.contract_start_date ? new Date(primaryLine.contract_start_date).toLocaleDateString() : 'recent submission'}, and subsequent discussion, we are pleased to inform you that company has decided to place order for the supply of {primaryLine.product_description || 'IT Services'} with your company.</p>
                              </div>
                              <div className="avoid-break mt-4 w-full">
                                <table className="w-full text-left border-collapse border border-slate-400 table-fixed">
                                  <thead>
                                    <tr className="text-[10px] uppercase font-black bg-slate-50 border-b border-slate-400 text-slate-700">
                                      <th className="py-2 px-2 border-r border-slate-400 text-center w-[10%]">Sr.No.</th>
                                      <th className="py-2 px-2 border-r border-slate-400 w-[45%]">Description & Scope</th>
                                      <th className="py-2 px-2 border-r border-slate-400 text-center w-[15%]">QUANTITY</th>
                                      <th className="py-2 px-2 border-r border-slate-400 text-right w-[15%]">RATE UNIT</th>
                                      <th className="py-2 px-2 text-right w-[15%]">Total (Rs.)</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {historyPoItems.map((item, index) => (
                                      <tr key={index} className="border-b border-slate-300">
                                        <td className="py-2 px-2 border-r border-slate-400 text-center font-mono">0{index + 1}</td>
                                        <td className="py-2 px-2 border-r border-slate-400 font-bold text-slate-900 break-words" contentEditable="true">{item.product_description} {item.make_brand && `(${item.make_brand})`}</td>
                                        <td className="py-2 px-2 border-r border-slate-400 text-center font-mono font-bold" contentEditable="true">{item.quantity} Nos</td>
                                        <td className="py-2 px-2 border-r border-slate-400 text-right font-mono" contentEditable="true">{((item.base_total_value) / (item.quantity || 1)).toLocaleString('en-IN', {minimumFractionDigits: 2})}</td>
                                        <td className="py-2 px-2 text-right font-mono font-bold text-slate-900" contentEditable="true">{(item.base_total_value).toLocaleString('en-IN', {minimumFractionDigits: 2})}</td>
                                      </tr>
                                    ))}
                                    <tr className="border-t-2 border-slate-400 font-bold">
                                      <td colSpan="4" className="py-1.5 px-2 border-r border-slate-400 text-right">Basic Total Value</td>
                                      <td className="py-1.5 px-2 text-right font-mono text-sm" contentEditable="true">{historyPoItems.reduce((acc, curr) => acc + curr.base_total_value, 0).toLocaleString('en-IN', {minimumFractionDigits: 2})}</td>
                                    </tr>
                                    <tr className="font-bold">
                                      <td colSpan="4" className="py-1.5 px-2 border-r border-slate-400 text-right">GST Adjustment</td>
                                      <td className="py-1.5 px-2 text-right font-mono text-slate-700" contentEditable="true">{(historyPoItems.reduce((acc, curr) => acc + curr.net_amount_payable, 0) - historyPoItems.reduce((acc, curr) => acc + curr.base_total_value, 0)).toLocaleString('en-IN', {minimumFractionDigits: 2})}</td>
                                    </tr>
                                    <tr className="font-black bg-slate-100 border-t border-slate-400 text-black">
                                      <td colSpan="4" className="py-2 px-2 border-r border-slate-400 text-right uppercase text-[10px]">Net Amount Payable</td>
                                      <td className="py-2 px-2 text-right font-mono text-base" contentEditable="true">{(selectedHistoryTicket.grand_total || 0).toLocaleString('en-IN', {minimumFractionDigits: 2})}</td>
                                    </tr>
                                    <tr>
                                      <td colSpan="5" className="py-2 px-3 italic font-semibold text-slate-700 border-t border-slate-400 text-center" contentEditable="true">
                                        (Rupees {convertNumberToWords(Math.round(selectedHistoryTicket.grand_total || 0))})
                                      </td>
                                    </tr>
                                  </tbody>
                                </table>
                              </div>
                              <div className="grid grid-cols-12 gap-2 text-[11px] leading-tight text-slate-800 mt-6 avoid-break w-full" contentEditable="true">
                                <div className="col-span-1 font-bold">a)</div>
                                <div className="col-span-3 font-bold uppercase">TERMS OF PAYMENTS</div>
                                <div className="col-span-8">{primaryLine.payment_terms || "100% Payment shall be paid after receipt of material at site."}</div>
                                
                                <div className="col-span-1 font-bold">b)</div>
                                <div className="col-span-3 font-bold uppercase">DELIVERY / DEPLOYMENT</div>
                                <div className="col-span-8">Time is an essence of this Agreement. The services has to be activated within {primaryLine.time_of_delivery || "2-3 days"} from the date of issue of PO.</div>
                                
                                <div className="col-span-1 font-bold">c)</div>
                                <div className="col-span-3 font-bold uppercase">PROJECT</div>
                                <div className="col-span-8 font-bold">{selectedHistoryTicket.project_name}</div>
                              </div>
                              <p className="font-bold text-[11px] mt-4 avoid-break w-full">Our GST Registration no.: 27AAACA3640H1Z0 (Please Confirm the GST No. Before the Preparation of Invoices.)</p>
                              
                              <div contentEditable="true" className="pt-4 text-[11px] leading-relaxed text-slate-800 space-y-3 w-full">
                                <p className="font-bold avoid-break">The placement of order is subject to the following Terms & Conditions:-</p>
                                
                                <p className="avoid-break"><strong>1. PRICE:</strong><br/>The cost of Subscription with GST as shown above is Rs. {(selectedHistoryTicket.grand_total || 0).toLocaleString('en-IN')}/- (Rupees {convertNumberToWords(Math.round(selectedHistoryTicket.grand_total || 0))}).</p>
                                
                                <p className="avoid-break"><strong>2. VALIDITY / TENURE:</strong><br/>The subscription/license is valid for {primaryLine.contract_tenure_months || 12} Months from the date of activation.</p>
                                
                                <p className="avoid-break"><strong>3. UPTIME & SUPPORT:</strong><br/>Vendor guarantees standard SLA uptime and provides technical support during the tenure without any financial implications.</p>
                                
                                <p className="avoid-break"><strong>4. TAXES & DUTIES:</strong><br/>Prevailing Taxes & Duties (i.e. GST) shall be as shown above.</p>
                                
                                <p className="avoid-break"><strong>5. CORRESPONDENCE:</strong><br/>All the correspondence pertaining to this order is to be made to:<br/>M/s. Aarvi Encon Ltd.<br/>B-1/603, 6th Floor, Marathon Innova, Marathon Nextgen Complex, G.K. Marg Lower Parel (W), Mumbai -400013.<br/>Tel: 022-40499999</p>
                                
                                <p className="avoid-break"><strong>6. REFERENCE:</strong><br/>Quotation Dated {primaryLine.contract_start_date ? new Date(primaryLine.contract_start_date).toLocaleDateString() : 'Recently Submitted'}.</p>
                                
                                <p className="avoid-break"><strong>7. BILLING:</strong><br/>Tax invoice to be submitted along with activation proof/license keys. Original Bill to be submitted to Head Office Mumbai with copy of Bill to Site for Certification / Verification.</p>
                                
                                <p className="avoid-break"><strong>8. DELIVERY / ACTIVATION DETAILS:</strong><br/>Contract Person: {primaryLine.site_contact_person || "Site Coordinator"}, Contact No.: {primaryLine.site_contact_phone || "N/A"}.<br/><span className="font-bold uppercase">{selectedHistoryTicket.project_name}</span><br/>{primaryLine.delivery_address || "Address Pending"}</p>
                                
                                <p className="avoid-break"><strong>9. LEGAL COMPLIANCE:</strong><br/>Any disputes or differences arising between the Client and Vendor with respect to this Agreement and terms & conditions or any other matter connected with or incidental thereto, it should be exclusive under the arbitration and jurisdiction of the courts of Mumbai. The venue of arbitration shall be in Mumbai.</p>
                                
                                <p className="avoid-break pt-2">Please acknowledge of the duplicate of this Document as an acceptance of this Agreement.<br/><br/>Thanking you,<br/>Yours faithfully</p>
                              </div>
                            </div>
                          )}
                          {/* 🎯 UNIVERSAL 2-COLUMN SIGNATURE STRIP */}
                          <div className="pt-16 mt-16 flex justify-between items-end text-xs font-sans relative z-10 avoid-break w-full" contentEditable="false">
                            <div className="w-64 text-left space-y-1">
                              <p className="text-[11px] text-slate-800 mb-10">Yours faithfully<br/><strong>For {selectedHistoryTicket.category === 'GOODS' || selectedHistoryTicket.category === 'FOOD' ? 'M/s. AARVI ENCON LTD.' : 'AARVI ENCON LIMITED'}</strong></p>
                              <span className="text-[11px] font-black text-slate-900 uppercase tracking-wide block border-t border-slate-400 pt-2">Authorized Signatory</span>
                            </div>
                            
                            {selectedHistoryTicket.category === 'FOOD' && (
                              <div className="text-[10px] font-mono font-black text-slate-400 select-none tracking-widest self-end pb-1 hidden sm:block">
                                AEL-04-IMSF-PURCH-004
                              </div>
                            )}
                            <div className="w-64 text-right space-y-1">
                              <p className="text-[11px] text-slate-800 mb-10 text-center">{selectedHistoryTicket.category === 'GOODS' ? 'Signature & Seal of the Supplier' : 'Signature & seal of the contractor'}<br/>{selectedHistoryTicket.category === 'GOODS' ? 'Accepted & Agreed of the above Said Terms and Conditions' : 'accepted & agreed of the above said terms & conditions'}</p>
                              <span className="text-[11px] font-black text-slate-900 uppercase tracking-wide block border-t border-slate-400 pt-2 text-center">Accepted by {selectedHistoryTicket.category === 'GOODS' ? 'Supplier' : 'Contractor'}</span>
                            </div>
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                </Card>
              ) : (
                <div className="h-64 border border-dashed border-slate-300 rounded-xl bg-white flex flex-col items-center justify-center text-slate-400 text-sm p-6 text-center">
                  <FileCheck size={35} className="mb-3 text-slate-300" />
                  <h3 className="font-bold text-[#2c2a57] uppercase tracking-widest text-xs mb-1">Matrix Vault</h3>
                  <p className="text-xs text-slate-500 max-w-sm">Select a processed procurement run from the ledger to view its finalized printable document.</p>
                </div>
              )}

              {/* AUDIT LOGS TRAIL SECTION */}
              {selectedHistoryTicket && historyLogs.length > 0 && (
                <Card className="p-4 space-y-4 bg-white border-slate-200 print:hidden">
                  <div className="flex items-center space-x-2 text-slate-500 font-bold text-xs uppercase tracking-wider">
                    <MessageSquare size={14} /> <span>Complete Requisition Audit Log</span>
                  </div>
                  <div className="space-y-2.5 max-h-60 overflow-y-auto pr-1 custom-scrollbar divide-y divide-slate-100">
                    {historyLogs.map((log, lIdx) => (
                      <div key={lIdx} className="pt-2 first:pt-0 space-y-1 text-xs">
                        <div className="flex justify-between items-center text-[10px] font-bold">
                          <span className="text-[#2c2a57]">{log.user_name}</span>
                          <span className="text-slate-400 font-mono">{log.timestamp}</span>
                        </div>
                        <p className={`text-[11px] font-bold ${log.action_taken.includes("CRITICAL ALERT") ? "text-rose-600" : "text-indigo-700"}`}>
                          {log.action_taken}
                        </p>
                        {log.remarks && (
                          <div className={`text-xs font-medium p-2 rounded border mt-1 flex flex-col gap-1 ${log.action_taken.includes("CRITICAL ALERT") ? "bg-rose-50 border-rose-200 text-rose-800" : "bg-slate-50 border-slate-200 text-slate-700"}`}>
                            <span>{log.remarks.split(' | Proof')[0]}</span>
                            {log.remarks.includes('Proof File:') && (
                              <button
                                type="button"
                                onClick={() => handlePreviewFile(log.remarks.split('Proof File: ')[1], `Audit Attachment`)}
                                className="text-indigo-600 hover:underline text-[10px] font-bold flex items-center gap-1 w-max mt-1"
                              >
                                <Paperclip size={11} /> View Attachment Proof
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </Card>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}