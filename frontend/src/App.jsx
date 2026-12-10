// src/App.jsx
import React, { useState } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate, useNavigate } from 'react-router-dom';
import Layout from './components/layout/Layout';
import SiteCoordinatorDashboard from './components/SiteCoordinatorDashboard';
import SiteManagerDashboard from './components/SiteManagerDashboard';
import PurchaseExecutiveDashboard from './components/PurchaseExecutiveDashboard';
import ProjectManagerDashboard from './components/ProjectManagerDashboard';
import DirectorDashboard from './components/DirectorDashboard'; // 🎯 ALL-IN-ONE DIRECTOR VIEW
import VendorMasterDesk from './components/VendorMasterDesk';
import Login from './components/Login'; 
import ITAdminDashboard from './components/ITAdminDashboard'; 
import PODistributionDashboard from './components/PODistributionDashboard'; 
import MasterPOLedgerDesk from './components/MasterPOLedgerDesk'; 
import AccountsDesk from './components/AccountsDesk';
import ManagerRequestPortal from './components/ManagerRequestPortal';
import InvoiceRecoveryDashboard from './components/InvoiceRecoveryDashboard';
import ProjectDirectoryDesk from './components/ProjectDirectoryDesk'; // 🎯 UPDATE #5: PROJECTS 360° & CLOSURE HUB

// 🎯 Smart Root Router Landing Check Wrapper
const getRoleHomePath = (role) => {
  switch (role) {
    case 'Site Coordinator':   return '/field-workspace';
    case 'Site Manager':       return '/vetting-gateway';
    case 'Purchase Executive': return '/sourcing-hub';
    case 'Project Manager':    return '/commercial-approvals';
    case 'Accounts':           return '/accounts-desk'; 
    case 'Accounts Executive': return '/accounts-desk'; 
    case 'Finance Manager':    return '/accounts-desk'; 
    case 'Invoice Team':       return '/invoice-recovery';
    case 'IT Manager':         return '/direct-procurement';
    case 'Director':           return '/corporate-approvals'; // Routes to the Unified Dashboard
    case 'Admin':              return '/admin';
    default:                   return '/field-workspace'; 
  }
};

// 🛡️ STRICT ROLE-BASED ROUTE GUARD
const RoleRoute = ({ allowedRoles, userRole, children }) => {
  if (!allowedRoles.includes(userRole)) {
    return <Navigate to={getRoleHomePath(userRole)} replace />;
  }
  return children;
};

// 🎯 INNER ROUTE COMPONENT
function AppRoutes({ userSession, setUserSession }) {
  const currentRole = userSession.role;
  const navigate = useNavigate();

  // Callback to jump from Director Analytics -> Master PO Ledger
  const handleDirectorLedgerNavigation = (projectCode) => {
    navigate('/po-ledger');
  };

  return (
    <Routes>
      <Route path="/" element={<Layout userSession={userSession} setUserSession={setUserSession} />}>
        
        {/* ⚡ BASE REDIRECTOR */}
        <Route index element={<Navigate to={getRoleHomePath(currentRole)} replace />} />
        
        <Route path="field-workspace" element={
          <RoleRoute allowedRoles={['Site Coordinator']} userRole={currentRole}>
            <SiteCoordinatorDashboard currentUser={userSession} />
          </RoleRoute>
        } />
        
        <Route path="vetting-gateway" element={
          <RoleRoute allowedRoles={['Site Manager', 'Project Manager']} userRole={currentRole}>
            <SiteManagerDashboard currentUser={userSession} />
          </RoleRoute>
        } />
        
        <Route path="sourcing-hub" element={
          <RoleRoute allowedRoles={['Purchase Executive']} userRole={currentRole}>
            <PurchaseExecutiveDashboard currentUser={userSession} />
          </RoleRoute>
        } />
        
        <Route path="commercial-approvals" element={
          <RoleRoute allowedRoles={['Project Manager']} userRole={currentRole}>
            <ProjectManagerDashboard currentUser={userSession} />
          </RoleRoute>
        } />

        {/* 🎯 UNIFIED DIRECTOR DASHBOARD (Analytics + Approvals + History) */}
        <Route path="corporate-approvals" element={
          <RoleRoute allowedRoles={['Director']} userRole={currentRole}>
            <DirectorDashboard 
              currentUser={userSession} 
              onNavigateToLedger={handleDirectorLedgerNavigation}
            />
          </RoleRoute>
        } />
        
        {/* 🎯 ACCOUNTS DEPARTMENT WORKSPACE */}
        <Route path="accounts-desk" element={
          <RoleRoute allowedRoles={['Accounts', 'Accounts Executive', 'Finance Manager']} userRole={currentRole}>
            <AccountsDesk currentUser={userSession} />
          </RoleRoute>
        } />

        {/* 🎯 INVOICE & CLIENT RECOVERY DESK (Shared Visibility; Scoped in Component & API) */}
        <Route path="invoice-recovery" element={
          <RoleRoute 
            allowedRoles={[
              'Invoice Team', 
              'Accounts', 
              'Accounts Executive', 
              'Finance Manager', 
              'Purchase Executive', 
              'Project Manager', 
              'Director', 
              'Admin'
            ]} 
            userRole={currentRole}
          >
            <InvoiceRecoveryDashboard currentUser={userSession} />
          </RoleRoute>
        } />

        {/* 🎯 UPDATE #5: PROJECTS 360° PORTFOLIO & 3-STEP CLOSURE COMMAND CENTER */}
        <Route path="projects" element={
          <RoleRoute
            allowedRoles={[
              'Site Coordinator',
              'Site Manager',
              'Purchase Executive',
              'Project Manager',
              'Accounts',
              'Accounts Executive',
              'Finance Manager',
              'Invoice Team',
              'IT Manager',
              'Director',
              'Admin'
            ]}
            userRole={currentRole}
          >
            <ProjectDirectoryDesk currentUser={userSession} />
          </RoleRoute>
        } />

        {/* ⚡ FAST-TRACK ROUTES */}
        <Route path="direct-procurement" element={
          <RoleRoute allowedRoles={['Project Manager', 'IT Manager', 'Director', 'Admin']} userRole={currentRole}>
            <ManagerRequestPortal currentUser={userSession} />
          </RoleRoute>
        } />
        
        <Route path="direct-request" element={
          <RoleRoute allowedRoles={['Project Manager', 'IT Manager', 'Director', 'Admin']} userRole={currentRole}>
            <ManagerRequestPortal currentUser={userSession} />
          </RoleRoute>
        } />

        {/* 🛠️ GLOBAL SHARED / UTILITY ROUTES */}
        <Route path="vetting" element={
          <RoleRoute allowedRoles={['Project Manager']} userRole={currentRole}>
            <SiteManagerDashboard currentUser={userSession} />
          </RoleRoute>
        } />

        <Route path="pos" element={
          <RoleRoute allowedRoles={['Purchase Executive', 'Project Manager', 'Director']} userRole={currentRole}>
            <PODistributionDashboard currentUser={userSession} />
          </RoleRoute>
        } />
        
        <Route path="po-ledger" element={
          <MasterPOLedgerDesk currentUser={userSession} />
        } />

        <Route path="vendors" element={
          <RoleRoute allowedRoles={['Purchase Executive', 'Project Manager', 'Director', 'Admin']} userRole={currentRole}>
            <VendorMasterDesk />
          </RoleRoute>
        } />

        <Route path="admin" element={
          <RoleRoute allowedRoles={['Admin', 'Purchase Executive']} userRole={currentRole}>
            <ITAdminDashboard />
          </RoleRoute>
        } />

        {/* 🔔 NOTIFICATION LINK ALIASES & FALLBACK REDIRECTS (No Dead "Coming Soon" Landing) */}
        <Route path="dashboard/raise" element={<Navigate to="/field-workspace" replace />} />
        <Route path="dashboard/handshake" element={<Navigate to="/field-workspace" replace />} />
        <Route path="dashboard/vetting" element={<Navigate to={currentRole === 'Project Manager' ? '/vetting' : '/vetting-gateway'} replace />} />
        <Route path="dashboard/sourcing" element={<Navigate to="/sourcing-hub" replace />} />
        <Route path="dashboard/po-ledger" element={<Navigate to="/po-ledger" replace />} />
        <Route path="dashboard/projects" element={<Navigate to="/projects" replace />} />
        <Route path="dashboard/management" element={<Navigate to={getRoleHomePath(currentRole)} replace />} />
        <Route path="inbox" element={<Navigate to={getRoleHomePath(currentRole)} replace />} />
        <Route path="dashboard" element={<Navigate to={getRoleHomePath(currentRole)} replace />} />
        <Route path="*" element={<Navigate to={getRoleHomePath(currentRole)} replace />} />
        
      </Route>
    </Routes>
  );
}

// 🎯 MAIN WRAPPER
export default function App() {
  const [userSession, setUserSession] = useState(() => {
    const saved = localStorage.getItem('aarvi_session') || sessionStorage.getItem('aarvi_session');
    return saved ? JSON.parse(saved) : null;
  });

  if (!userSession) {
    return (
      <Login 
        onLoginSuccess={(profile) => {
          // Ensure user lands directly on their active role workspace upon login
          window.history.replaceState(null, '', getRoleHomePath(profile.role));
          setUserSession(profile);
        }} 
      />
    );
  }

  return (
    <Router>
      <AppRoutes userSession={userSession} setUserSession={setUserSession} />
    </Router>
  );
}