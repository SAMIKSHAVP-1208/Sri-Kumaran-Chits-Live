import type { ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { AdminLayout } from './layouts/AdminLayout';
import { CustomerLayout } from './layouts/CustomerLayout';
import { AdminAuctionsPage } from './pages/admin/AdminAuctionsPage';
import { AdminCollectionsPage } from './pages/admin/AdminCollectionsPage';
import { AdminDashboardPage } from './pages/admin/AdminDashboardPage';
import { AdminSettingsPage } from './pages/admin/AdminSettingsPage';
import { ChitGroupDetailPage } from './pages/admin/ChitGroupDetailPage';
import { ChitGroupsPage } from './pages/admin/ChitGroupsPage';
import { MembersPage } from './pages/admin/MembersPage';
import { AdminLoginPage } from './pages/auth/AdminLoginPage';
import { CustomerLoginPage } from './pages/auth/CustomerLoginPage';
import { PendingApprovalPage } from './pages/auth/PendingApprovalPage';
import { CustomerAuctionsPage } from './pages/customer/CustomerAuctionsPage';
import { CustomerChitsPage } from './pages/customer/CustomerChitsPage';
import { CustomerDashboardPage } from './pages/customer/CustomerDashboardPage';
import { CustomerPaymentsPage } from './pages/customer/CustomerPaymentsPage';
import { CustomerPayoutsPage } from './pages/customer/CustomerPayoutsPage';
import { CustomerProfilePage } from './pages/customer/CustomerProfilePage';

function FullPageLoader() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-[#F4F6F9] text-sm text-slate-500">
      Loading Sri Kumaran Chits...
    </div>
  );
}

function AdminRoute({ children }: { children: ReactNode }) {
  const { profile, loading } = useAuth();
  if (loading) return <FullPageLoader />;
  if (!profile) return <Navigate to="/admin/login" replace />;
  if ((profile.role === 'owner' || profile.role === 'admin') && profile.status === 'active') {
    return <>{children}</>;
  }
  if (profile.role === 'customer' && profile.status === 'active' && profile.customerId) {
    return <Navigate to="/customer" replace />;
  }
  return <Navigate to="/admin/login" replace />;
}

function CustomerRoute({ children }: { children: ReactNode }) {
  const { profile, loading } = useAuth();
  if (loading) return <FullPageLoader />;
  if (!profile) return <Navigate to="/customer/login" replace />;
  if (profile.role === 'customer' && profile.status === 'active' && profile.customerId) {
    return <>{children}</>;
  }
  if (profile.role === 'customer') {
    return <Navigate to="/customer/pending" replace />;
  }
  return <Navigate to="/admin" replace />;
}

function PendingRoute({ children }: { children: ReactNode }) {
  const { profile, loading } = useAuth();
  if (loading) return <FullPageLoader />;
  if (!profile) return <Navigate to="/customer/login" replace />;
  if (profile.role === 'owner' || profile.role === 'admin') {
    return <Navigate to="/admin" replace />;
  }
  if (profile.status === 'active' && profile.customerId) {
    return <Navigate to="/customer" replace />;
  }
  return <>{children}</>;
}

function RootRedirect() {
  const { profile, loading } = useAuth();
  if (loading) return <FullPageLoader />;
  if (profile && (profile.role === 'owner' || profile.role === 'admin') && profile.status === 'active') {
    return <Navigate to="/admin" replace />;
  }
  if (profile && profile.role === 'customer' && profile.status === 'active' && profile.customerId) {
    return <Navigate to="/customer" replace />;
  }
  if (profile && profile.role === 'customer') {
    return <Navigate to="/customer/pending" replace />;
  }
  return <Navigate to="/admin/login" replace />;
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<RootRedirect />} />
          <Route path="/admin/login" element={<AdminLoginPage />} />
          <Route path="/customer/login" element={<CustomerLoginPage />} />
          <Route
            path="/customer/pending"
            element={
              <PendingRoute>
                <PendingApprovalPage />
              </PendingRoute>
            }
          />

          <Route
            path="/admin"
            element={
              <AdminRoute>
                <AdminLayout />
              </AdminRoute>
            }
          >
            <Route index element={<AdminDashboardPage />} />
            <Route path="chit-groups" element={<ChitGroupsPage />} />
            <Route path="chit-groups/:id" element={<ChitGroupDetailPage />} />
            <Route path="members" element={<MembersPage />} />
            <Route path="auctions" element={<AdminAuctionsPage />} />
            <Route path="collections" element={<AdminCollectionsPage />} />
            <Route path="settings" element={<AdminSettingsPage />} />
          </Route>

          <Route
            path="/customer"
            element={
              <CustomerRoute>
                <CustomerLayout />
              </CustomerRoute>
            }
          >
            <Route index element={<CustomerDashboardPage />} />
            <Route path="chits" element={<CustomerChitsPage />} />
            <Route path="auctions" element={<CustomerAuctionsPage />} />
            <Route path="payments" element={<CustomerPaymentsPage />} />
            <Route path="payouts" element={<CustomerPayoutsPage />} />
            <Route path="profile" element={<CustomerProfilePage />} />
          </Route>

          <Route path="*" element={<RootRedirect />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
