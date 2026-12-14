import { useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  Award,
  CalendarDays,
  IndianRupee,
  Layers,
  LayoutDashboard,
  LogOut,
  Menu,
  UserCircle,
  X,
} from 'lucide-react';
import { BrandLogo } from '../components/BrandLogo';
import { useAuth } from '../contexts/AuthContext';

const CUSTOMER_NAV_ITEMS = [
  { to: '/customer', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/customer/chits', label: 'My Chits', icon: Layers, end: false },
  { to: '/customer/auctions', label: 'Monthly Schedule', icon: CalendarDays, end: false },
  { to: '/customer/payments', label: 'My Payments', icon: IndianRupee, end: false },
  { to: '/customer/payouts', label: 'Payout Details', icon: Award, end: false },
  { to: '/customer/profile', label: 'My Profile', icon: UserCircle, end: false },
];

function getCustomerPageTitle(pathname: string): string {
  if (pathname === '/customer') return 'Dashboard';
  if (pathname.startsWith('/customer/chits')) return 'My Chits';
  if (pathname.startsWith('/customer/auctions')) return 'Monthly Schedule';
  if (pathname.startsWith('/customer/payments')) return 'My Payments';
  if (pathname.startsWith('/customer/payouts')) return 'Payout Details';
  if (pathname.startsWith('/customer/profile')) return 'My Profile';
  return 'Customer Portal';
}

export function CustomerLayout() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const { profile, settings, signOutUser } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  const handleSignOut = async () => {
    await signOutUser();
    navigate('/customer/login', { replace: true });
  };

  const sidebarContent = (
    <div className="flex flex-col h-full bg-navy-900 text-slate-100">
      <div className="px-5 py-6 border-b border-white/10">
        <div className="flex items-center gap-3.5">
          <BrandLogo src={settings.logoUrl} alt={settings.businessName} size="lg" />
          <div className="min-w-0">
            <p className="font-display text-sm font-semibold text-white tracking-wide leading-snug truncate">
              {settings.businessName}
            </p>
            <p className="text-xs text-gold-400/90 mt-0.5 truncate">{settings.tagline}</p>
          </div>
        </div>
      </div>

      <nav className="flex-1 px-3 py-5 space-y-1 overflow-y-auto" aria-label="Customer navigation">
        {CUSTOMER_NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            onClick={() => setSidebarOpen(false)}
            className={({ isActive }) =>
              `flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                isActive
                  ? 'bg-navy-700 text-white'
                  : 'text-slate-300 hover:bg-navy-800 hover:text-white'
              }`
            }
          >
            {({ isActive }) => (
              <>
                <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-gold-400' : 'text-slate-400'}`} />
                <span className="truncate">{label}</span>
              </>
            )}
          </NavLink>
        ))}
      </nav>

      <div className="p-4 border-t border-white/10">
        <div className="px-2 pb-3">
          <p className="text-sm font-medium text-white truncate">
            {profile?.customerName || profile?.fullName || profile?.email}
          </p>
          <p className="text-xs text-slate-400 truncate mt-0.5">Member · Read-only</p>
        </div>
        <button
          type="button"
          onClick={handleSignOut}
          className="w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium text-slate-300 hover:text-white hover:bg-navy-800 rounded-lg transition-colors cursor-pointer"
        >
          <LogOut className="w-4 h-4 shrink-0" />
          Sign Out
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#F4F6F9]">
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {sidebarOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/50"
            onClick={() => setSidebarOpen(false)}
          />
          <aside className="relative w-64 max-w-[82vw] h-full z-10">
            <button
              type="button"
              onClick={() => setSidebarOpen(false)}
              aria-label="Close navigation"
              className="absolute top-4 right-3 p-1.5 text-slate-300 hover:text-white rounded-lg"
            >
              <X className="w-5 h-5" />
            </button>
            {sidebarContent}
          </aside>
        </div>
      )}

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-20 h-14 bg-white border-b border-slate-200 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open navigation"
              className="lg:hidden p-2 -ml-2 text-slate-600 hover:text-slate-900 rounded-lg"
            >
              <Menu className="w-5 h-5" />
            </button>
            <h1 className="text-base font-semibold text-slate-900 truncate whitespace-nowrap">
              {getCustomerPageTitle(location.pathname)}
            </h1>
          </div>
          <span className="hidden sm:inline text-xs text-slate-500 whitespace-nowrap">
            Customer Portal
          </span>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1380px] w-full mx-auto">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
