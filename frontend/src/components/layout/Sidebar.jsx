// src/components/layout/Sidebar.jsx
import React, { useState, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import axios from 'axios';
import {
  LayoutDashboard, FileSpreadsheet, FileCheck, ShieldAlert,
  LogOut, ShoppingCart, CheckSquare, ShieldCheck, Building2, Zap,
  Landmark, Receipt, FolderKanban, UserCog, Camera, MapPin, Phone, Mail, X, CheckCircle2, AlertTriangle
} from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';

const API_BASE_URL = "https://aarvi-procure-system.onrender.com/api";

const COMMON_BRANCHES = [
  "Mumbai HQ",
  "Ahmedabad Branch",
  "Vadodara / Baroda Branch",
  "Jamnagar Branch",
  "Chennai Branch",
  "Delhi / NCR Branch",
  "Pune Branch",
  "Hyderabad Branch",
  "Kolkata Branch",
  "Bangalore Branch"
];

export default function Sidebar({ isMobileOpen, setIsMobileOpen, userSession, setUserSession }) {
  const location = useLocation();
  const currentPath = location.pathname;

  // BADGE COUNTS STATE
  const [counts, setCounts] = useState({
    pending_sourcing: 0,
    pending_signature: 0,
    po_ledger_alerts: 0,
    pending_approvals: 0,
    pending_vetting: 0,
    pending_disbursements: 0,
    pending_employee_claims: 0,
    coordinator_queries: 0,
    pending_invoice_generation: 0,
    pending_client_recovery: 0,
    pending_project_closures: 0,
    accounts_total: 0,
    invoice_recovery_total: 0
  });

  // FEATURE 5: EDIT PROFILE MODAL STATES
  const [isProfileModalOpen, setIsProfileModalOpen] = useState(false);
  const [profileEmail, setProfileEmail] = useState(userSession?.email || '');
  const [profilePhone, setProfilePhone] = useState(userSession?.phone || '');
  const [profileBranch, setProfileBranch] = useState(userSession?.branch || '');
  const [profilePhotoUrl, setProfilePhotoUrl] = useState(userSession?.profile_photo_url || '');
  const [profilePhotoFile, setProfilePhotoFile] = useState(null);
  const [profilePhotoPreview, setProfilePhotoPreview] = useState('');
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileAlert, setProfileAlert] = useState(null);

  // Sync updated fields back to active storage & React session state
  const persistSessionProfile = useCallback((updatedFields) => {
    const useLocal = !!localStorage.getItem('aarvi_session');
    const storage = useLocal ? localStorage : sessionStorage;
    const raw = storage.getItem('aarvi_session');
    const existing = raw ? JSON.parse(raw) : (userSession || {});
    const merged = { ...existing, ...updatedFields };
    storage.setItem('aarvi_session', JSON.stringify(merged));
    if (setUserSession) {
      setUserSession(merged);
    }
  }, [userSession, setUserSession]);

  // Fetch latest profile fields (Phone, Branch, Email, Photo) silently on mount
  const fetchUserProfile = useCallback(async () => {
    if (!userSession?.id) return;
    try {
      const res = await axios.get(`${API_BASE_URL}/users/${userSession.id}/profile`);
      if (res.data) {
        const { email, phone, branch, profile_photo_url } = res.data;
        setProfileEmail(email || '');
        setProfilePhone(phone || '');
        setProfileBranch(branch || '');
        setProfilePhotoUrl(profile_photo_url || '');

        if (
          email !== userSession.email ||
          phone !== userSession.phone ||
          branch !== userSession.branch ||
          profile_photo_url !== userSession.profile_photo_url
        ) {
          persistSessionProfile({
            email: email || '',
            phone: phone || '',
            branch: branch || '',
            profile_photo_url: profile_photo_url || ''
          });
        }
      }
    } catch (err) {
      console.debug("Profile metadata sync idle");
    }
  }, [userSession?.id, userSession?.email, userSession?.phone, userSession?.branch, userSession?.profile_photo_url, persistSessionProfile]);

  useEffect(() => {
    fetchUserProfile();
  }, [fetchUserProfile]);

  const openProfileModal = () => {
    setProfileEmail(userSession?.email || profileEmail || '');
    setProfilePhone(userSession?.phone || profilePhone || '');
    setProfileBranch(userSession?.branch || profileBranch || '');
    setProfilePhotoFile(null);
    setProfilePhotoPreview('');
    setProfileAlert(null);
    setIsProfileModalOpen(true);
  };

  const handlePhotoFileSelect = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setProfilePhotoFile(file);
    setProfilePhotoPreview(URL.createObjectURL(file));
  };

  const handleSaveProfile = async (e) => {
    e.preventDefault();
    if (!userSession?.id) return;
    setProfileSaving(true);
    setProfileAlert(null);

    try {
      const formData = new FormData();
      formData.append('email', profileEmail.trim());
      formData.append('phone', profilePhone.trim());
      formData.append('branch', profileBranch.trim());
      if (profilePhotoFile) {
        formData.append('file', profilePhotoFile);
      }

      const res = await axios.put(`${API_BASE_URL}/users/${userSession.id}/profile`, formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });

      const updatedUser = res.data?.user || {};
      const nextFields = {
        email: updatedUser.email ?? profileEmail.trim(),
        phone: updatedUser.phone ?? profilePhone.trim(),
        branch: updatedUser.branch ?? profileBranch.trim(),
        profile_photo_url: updatedUser.profile_photo_url ?? profilePhotoUrl
      };

      setProfilePhotoUrl(nextFields.profile_photo_url);
      persistSessionProfile(nextFields);
      setProfileAlert({ type: 'success', message: 'Profile saved successfully!' });

      setTimeout(() => {
        setIsProfileModalOpen(false);
        setProfileAlert(null);
      }, 900);
    } catch (err) {
      setProfileAlert({
        type: 'error',
        message: err.response?.data?.detail || 'Failed to update profile. Please try again.'
      });
    } finally {
      setProfileSaving(false);
    }
  };

  // LIGHTWEIGHT SIDEBAR COUNTS FETCH
  const fetchCounts = useCallback(async () => {
    if (!userSession?.id) return;
    try {
      const res = await axios.get(`${API_BASE_URL}/sidebar-counts`, {
        params: { user_id: userSession.id, role: userSession.role }
      });
      const data = res.data || {};
      setCounts({
        ...data,
        pending_project_closures: data.pending_project_closures || 0,
        accounts_total: (data.pending_disbursements || 0) + (data.pending_employee_claims || 0),
        invoice_recovery_total: (data.pending_invoice_generation || 0) + (data.pending_client_recovery || 0)
      });
    } catch (err) {
      console.debug("Sidebar counts sync idle");
    }
  }, [userSession]);

  // RENDER FREE-OPTIMIZED TAB-AWARE POLLING (30 Seconds)
  useEffect(() => {
    let isMounted = true;
    const syncIfVisible = () => {
      if (document.visibilityState === 'visible' && isMounted) {
        fetchCounts();
      }
    };

    syncIfVisible();

    const interval = setInterval(syncIfVisible, 30000);
    document.addEventListener('visibilitychange', syncIfVisible);

    return () => {
      isMounted = false;
      clearInterval(interval);
      document.removeEventListener('visibilitychange', syncIfVisible);
    };
  }, [fetchCounts]);

  // DYNAMIC ROLE-BASED NAVIGATION WITH BADGE MAPPINGS
  const getNavItems = (role) => {
    switch (role) {
      case 'Site Coordinator':
        return [
          { name: 'Field Workspace', path: '/field-workspace', icon: FileSpreadsheet, badgeKey: 'coordinator_queries', badgeColor: 'bg-rose-500 text-white' },
          { name: 'Master PO Ledger', path: '/po-ledger', icon: FileCheck, badgeKey: 'po_ledger_alerts', badgeColor: 'bg-amber-500 text-white' },
          { name: 'Projects & Closure', path: '/projects', icon: FolderKanban, badgeKey: 'pending_project_closures', badgeColor: 'bg-indigo-600 text-white' },
        ];
      case 'Site Manager':
        return [
          { name: 'Vetting Gateway', path: '/vetting-gateway', icon: ShieldAlert, badgeKey: 'pending_vetting', badgeColor: 'bg-amber-500 text-white' },
          { name: 'Projects & Closure', path: '/projects', icon: FolderKanban, badgeKey: 'pending_project_closures', badgeColor: 'bg-indigo-600 text-white' },
        ];
      case 'Purchase Executive':
        return [
          { name: 'Sourcing Hub', path: '/sourcing-hub', icon: ShoppingCart, badgeKey: 'pending_sourcing', badgeColor: 'bg-indigo-600 text-white' },
          { name: 'PO Distribution', path: '/pos', icon: FileCheck, badgeKey: 'pending_signature', badgeColor: 'bg-[#2c2a57] text-white' },
          { name: 'Master PO Ledger', path: '/po-ledger', icon: FileSpreadsheet, badgeKey: 'po_ledger_alerts', badgeColor: 'bg-rose-600 text-white' },
          { name: 'Projects & Closure', path: '/projects', icon: FolderKanban, badgeKey: 'pending_project_closures', badgeColor: 'bg-purple-600 text-white' },
          { name: 'Invoice & Recovery Desk', path: '/invoice-recovery', icon: Receipt, badgeKey: 'invoice_recovery_total', badgeColor: 'bg-amber-500 text-white' },
          { name: 'Vendor Directory', path: '/vendors', icon: Building2 },
          { name: 'IT Control Center', path: '/admin', icon: ShieldCheck }
        ];
      case 'Project Manager':
        return [
          { name: 'Commercial Approvals', path: '/commercial-approvals', icon: CheckSquare, badgeKey: 'pending_approvals', badgeColor: 'bg-amber-500 text-white' },
          { name: 'Technical Vetting', path: '/vetting', icon: ShieldAlert, badgeKey: 'pending_vetting', badgeColor: 'bg-indigo-600 text-white' },
          { name: 'Direct Procurement', path: '/direct-request', icon: Zap },
          { name: 'Projects & Closure', path: '/projects', icon: FolderKanban, badgeKey: 'pending_project_closures', badgeColor: 'bg-rose-600 text-white' },
          { name: 'Master PO Ledger', path: '/po-ledger', icon: FileCheck, badgeKey: 'po_ledger_alerts', badgeColor: 'bg-rose-600 text-white' },
          { name: 'Invoice & Recovery Desk', path: '/invoice-recovery', icon: Receipt, badgeKey: 'invoice_recovery_total', badgeColor: 'bg-amber-500 text-white' },
        ];
      case 'Accounts Executive':
      case 'Accounts':
      case 'Finance Manager':
        return [
          { name: 'Accounts Desk', path: '/accounts-desk', icon: Landmark, badgeKey: 'accounts_total', badgeColor: 'bg-[#0b9c54] text-white' },
          { name: 'Projects & Closure', path: '/projects', icon: FolderKanban, badgeKey: 'pending_project_closures', badgeColor: 'bg-rose-600 text-white' },
          { name: 'Invoice & Recovery Desk', path: '/invoice-recovery', icon: Receipt, badgeKey: 'invoice_recovery_total', badgeColor: 'bg-amber-500 text-white' },
          { name: 'Master PO Ledger', path: '/po-ledger', icon: FileSpreadsheet, badgeKey: 'po_ledger_alerts', badgeColor: 'bg-rose-600 text-white' },
        ];
      case 'Invoice Team':
        return [
          { name: 'Invoice & Recovery Desk', path: '/invoice-recovery', icon: Receipt, badgeKey: 'invoice_recovery_total', badgeColor: 'bg-amber-500 text-white' },
          { name: 'Projects & Closure', path: '/projects', icon: FolderKanban },
          { name: 'Master PO Ledger', path: '/po-ledger', icon: FileSpreadsheet },
        ];
      case 'IT Manager':
        return [
          { name: 'Direct Procurement', path: '/direct-procurement', icon: Zap },
          { name: 'Projects & Closure', path: '/projects', icon: FolderKanban },
          { name: 'Master PO Ledger', path: '/po-ledger', icon: FileCheck, badgeKey: 'po_ledger_alerts', badgeColor: 'bg-rose-600 text-white' },
        ];
      case 'Director':
        return [
          { name: 'Corporate Approvals', path: '/corporate-approvals', icon: CheckSquare, badgeKey: 'pending_approvals', badgeColor: 'bg-amber-500 text-white' },
          { name: 'Projects & Closure', path: '/projects', icon: FolderKanban, badgeKey: 'pending_project_closures', badgeColor: 'bg-rose-600 text-white' },
          { name: 'Invoice & Recovery Desk', path: '/invoice-recovery', icon: Receipt, badgeKey: 'invoice_recovery_total', badgeColor: 'bg-amber-500 text-white' },
          { name: 'Master PO Ledger', path: '/po-ledger', icon: FileCheck, badgeKey: 'po_ledger_alerts', badgeColor: 'bg-rose-600 text-white' },
        ];
      case 'Admin':
        return [
          { name: 'IT Control Center', path: '/admin', icon: ShieldCheck },
          { name: 'Projects & Closure', path: '/projects', icon: FolderKanban, badgeKey: 'pending_project_closures', badgeColor: 'bg-rose-600 text-white' },
          { name: 'Invoice & Recovery Desk', path: '/invoice-recovery', icon: Receipt, badgeKey: 'invoice_recovery_total', badgeColor: 'bg-amber-500 text-white' },
          { name: 'Direct Procurement', path: '/direct-procurement', icon: Zap }
        ];
      default:
        return [
          { name: 'Dashboard', path: '/dashboard', icon: LayoutDashboard }
        ];
    }
  };

  const navItems = getNavItems(userSession?.role);
  const avatarSrc = userSession?.profile_photo_url || profilePhotoUrl || '';
  const displayBranch = userSession?.branch || profileBranch || '';
  const initials = (userSession?.name || 'AO')
    .split(' ')
    .map(part => part[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  return (
    <>
      <aside
        className={`bg-white border-r border-slate-200 fixed top-16 bottom-10 left-0 z-40 w-64 flex flex-col justify-between transition-transform duration-300 ease-in-out
          ${isMobileOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'}
        `}
      >
        <div className="flex flex-col flex-1 min-h-0 overflow-y-auto custom-scrollbar justify-between">

          {/* TOP SECTION: MAIN NAVIGATION */}
          <div className="py-6 px-3 space-y-1">
            <div className="text-[10px] font-bold text-slate-400 uppercase tracking-widest px-3 mb-3 select-none">
              Main Navigation
            </div>

            <nav className="space-y-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                const isActive = currentPath === item.path;
                const badgeValue = item.badgeKey ? counts[item.badgeKey] : 0;

                return (
                  <Link
                    key={item.name}
                    to={item.path}
                    onClick={() => setIsMobileOpen(false)}
                    className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-sm font-semibold transition-all relative ${
                      isActive
                        ? 'bg-slate-100/80 text-[#2c2a57]'
                        : 'text-slate-500 hover:bg-slate-50 hover:text-[#2c2a57]'
                    }`}
                  >
                    <div className="flex items-center truncate">
                      {isActive && (
                        <div className="absolute left-0 top-2 bottom-2 w-1 bg-[#0b9c54] rounded-r-md"></div>
                      )}

                      <Icon
                        size={18}
                        className={`mr-3 flex-shrink-0 ${isActive ? 'text-[#0b9c54]' : 'text-slate-400'}`}
                      />
                      <span className="truncate">{item.name}</span>
                    </div>

                    {/* DYNAMIC NUMERIC BADGE PILL */}
                    {badgeValue > 0 && (
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-black font-mono tracking-tight shadow-3xs flex-shrink-0 ml-2 animate-in zoom-in ${item.badgeColor || 'bg-slate-800 text-white'}`}>
                        {badgeValue}
                      </span>
                    )}
                  </Link>
                );
              })}
            </nav>
          </div>

          {/* BOTTOM SECTION: PROFILE FOOTER, EDIT PROFILE & LOGOUT */}
          <div className="p-4 border-t border-slate-100 bg-slate-50/60 flex-shrink-0 space-y-2.5">

            {/* Real-time Current User Context Display with Avatar & Branch */}
            <div className="bg-white p-3 rounded-xl border border-slate-200 space-y-2.5">
              <div className="flex items-center gap-2.5">
                {avatarSrc ? (
                  <img
                    src={avatarSrc}
                    alt={userSession?.name || 'Profile'}
                    className="w-10 h-10 rounded-full object-cover border border-slate-200 flex-shrink-0"
                  />
                ) : (
                  <div className="w-10 h-10 rounded-full bg-[#2c2a57] text-white flex items-center justify-center text-xs font-black flex-shrink-0">
                    {initials}
                  </div>
                )}

                <div className="min-w-0 flex-1">
                  <p className="text-sm font-extrabold text-[#2c2a57] truncate">
                    {userSession?.name || 'Aarvi Operator'}
                  </p>
                  <p className="text-[11px] text-[#0b9c54] font-bold truncate">
                    {userSession?.role || 'System Profile'}
                  </p>
                  {displayBranch && (
                    <p className="text-[10px] text-slate-500 font-semibold truncate flex items-center gap-1 mt-0.5">
                      <MapPin size={10} className="text-indigo-500 flex-shrink-0" />
                      <span className="truncate">{displayBranch}</span>
                    </p>
                  )}
                </div>
              </div>

              {/* Feature 5: Edit Profile Trigger */}
              <button
                type="button"
                onClick={openProfileModal}
                className="w-full flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-bold text-[#2c2a57] bg-slate-50 hover:bg-indigo-50 border border-slate-200 hover:border-indigo-200 rounded-lg transition-colors cursor-pointer"
              >
                <UserCog size={13} className="text-indigo-600" />
                <span>Edit Profile</span>
              </button>
            </div>

            {/* Fully Functional Logout Action Button */}
            <button
              onClick={() => {
                localStorage.removeItem('aarvi_session');
                sessionStorage.removeItem('aarvi_session');
                window.history.replaceState(null, '', '/');
                setUserSession(null);
              }}
              className="w-full flex items-center justify-center space-x-2 px-3 py-2.5 text-slate-500 hover:text-rose-600 bg-white border border-slate-200 hover:border-rose-200 hover:bg-rose-50/50 rounded-lg text-sm font-semibold transition-all shadow-xs duration-150 cursor-pointer"
            >
              <LogOut size={16} className="flex-shrink-0" />
              <span>Secure Logout</span>
            </button>
          </div>
        </div>
      </aside>

      {/* FEATURE 5: GLOBAL EDIT PROFILE MODAL (Rendered via Portal to document.body) */}
      {isProfileModalOpen && createPortal(
        <div
          className="fixed inset-0 z-[120] bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200"
          onClick={() => !profileSaving && setIsProfileModalOpen(false)}
        >
          <div
            className="bg-white rounded-2xl shadow-2xl max-w-md w-full border border-slate-200 overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-[#2c2a57] px-5 py-4 text-white flex justify-between items-center">
              <div className="flex items-center gap-2.5">
                <div className="p-1.5 bg-white/15 rounded-lg">
                  <UserCog size={17} className="text-emerald-300" />
                </div>
                <div>
                  <h3 className="font-extrabold text-sm uppercase tracking-wider">Edit User Profile</h3>
                  <p className="text-[10px] text-slate-300">
                    {userSession?.name} • {userSession?.role}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={profileSaving}
                onClick={() => setIsProfileModalOpen(false)}
                className="text-slate-300 hover:text-white bg-white/10 p-1 rounded-full cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleSaveProfile} className="p-5 space-y-4">
              {profileAlert && (
                <div className={`p-3 rounded-xl flex items-center gap-2 text-xs font-bold border ${
                  profileAlert.type === 'success'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-rose-50 border-rose-200 text-rose-800'
                }`}>
                  {profileAlert.type === 'success' ? <CheckCircle2 size={15} /> : <AlertTriangle size={15} />}
                  <span>{profileAlert.message}</span>
                </div>
              )}

              {/* Profile Photo Picker */}
              <div className="flex items-center gap-4 bg-slate-50 p-3.5 rounded-xl border border-slate-200">
                {profilePhotoPreview || avatarSrc ? (
                  <img
                    src={profilePhotoPreview || avatarSrc}
                    alt="Avatar Preview"
                    className="w-16 h-16 rounded-full object-cover border-2 border-white shadow-sm flex-shrink-0"
                  />
                ) : (
                  <div className="w-16 h-16 rounded-full bg-[#2c2a57] text-white flex items-center justify-center text-lg font-black flex-shrink-0">
                    {initials}
                  </div>
                )}

                <div className="space-y-1.5 flex-1 min-w-0">
                  <p className="text-xs font-extrabold text-slate-700">Profile Photo</p>
                  <p className="text-[10px] text-slate-500">JPG, PNG, or WEBP image</p>
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white hover:bg-indigo-50 text-[#2c2a57] border border-slate-200 rounded-lg text-[11px] font-bold cursor-pointer transition-colors shadow-2xs">
                    <Camera size={13} className="text-indigo-600" />
                    <span>{profilePhotoFile ? 'Change Photo' : 'Upload Photo'}</span>
                    <input
                      type="file"
                      accept=".png,.jpg,.jpeg,.webp"
                      onChange={handlePhotoFileSelect}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>

              {/* Email */}
              <div className="space-y-1">
                <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                  <Mail size={11} className="text-slate-400" /> Official Email Address *
                </label>
                <input
                  type="email"
                  required
                  value={profileEmail}
                  onChange={(e) => setProfileEmail(e.target.value)}
                  placeholder="name@aarviencon.com"
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs font-semibold text-slate-800 focus:bg-white focus:border-[#2c2a57] outline-none"
                />
              </div>

              {/* Phone Number */}
              <div className="space-y-1">
                <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                  <Phone size={11} className="text-slate-400" /> Phone / WhatsApp Number *
                </label>
                <input
                  type="tel"
                  required
                  value={profilePhone}
                  onChange={(e) => setProfilePhone(e.target.value)}
                  placeholder="e.g. +91 98765 43210"
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs font-semibold text-slate-800 focus:bg-white focus:border-[#2c2a57] outline-none"
                />
              </div>

              {/* Branch (Select or Type Custom Branch) */}
              <div className="space-y-1">
                <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                  <MapPin size={11} className="text-slate-400" /> Operating Branch / Office *
                </label>
                <input
                  list="aarvi-branch-options"
                  required
                  value={profileBranch}
                  onChange={(e) => setProfileBranch(e.target.value)}
                  placeholder="Select or type branch (e.g. Mumbai HQ, Jamnagar...)"
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs font-semibold text-slate-800 focus:bg-white focus:border-[#2c2a57] outline-none"
                />
                <datalist id="aarvi-branch-options">
                  {COMMON_BRANCHES.map((b) => (
                    <option key={b} value={b} />
                  ))}
                </datalist>
              </div>

              <div className="pt-2 flex justify-end gap-2 border-t border-slate-100">
                <button
                  type="button"
                  disabled={profileSaving}
                  onClick={() => setIsProfileModalOpen(false)}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={profileSaving}
                  className="px-5 py-2 rounded-xl text-xs font-bold text-white bg-[#0b9c54] hover:bg-emerald-600 shadow-sm transition-colors disabled:opacity-50 cursor-pointer"
                >
                  {profileSaving ? 'Saving...' : 'Save Profile'}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}
    </>
  );
}