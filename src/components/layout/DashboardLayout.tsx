import * as React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { canSeeSection } from '@/lib/permissions';
import { ThemeToggle } from '@/components/common/ThemeToggle';
import { SoundToggle } from '@/components/common/SoundToggle';
import { BusinessSwitcher } from '@/components/dashboard/BusinessSwitcher';
import { InvitationBanner } from '@/components/common/InvitationBanner';
import { guardedNavigate } from '@/lib/navGuard';
import { syncPushIfEnabled } from '@/lib/push';
import { useModalBackGesture } from '@/hooks/useModalBackGesture';

interface DashboardLayoutProps {
  children: React.ReactNode;
  currentTab?: string;
}

const tabs = [
  {
    id: 'agenda',
    label: 'Agenda',
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
        <rect x="3" y="4" width="18" height="18" rx="2" />
        <path d="M16 2v4" strokeLinecap="round" />
        <path d="M8 2v4" strokeLinecap="round" />
        <path d="M3 10h18" strokeLinecap="round" />
      </svg>
    ),
  },
  {
    id: 'subscriptions',
    label: 'Subscripciones',
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
        <path d="M17 2l4 4-4 4" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M3 11v-1a4 4 0 0 1 4-4h14" strokeLinecap="round" />
        <path d="M7 22l-4-4 4-4" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M21 13v1a4 4 0 0 1-4 4H3" strokeLinecap="round" />
      </svg>
    ),
  },
  {
    id: 'services',
    label: 'Servicios',
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
        <path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0 2-2h-2" />
        <rect x="9" y="5" width="6" height="3" rx="1" />
      </svg>
    ),
  },
  {
    id: 'clients',
    label: 'Clientes',
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
        <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
        <circle cx="9" cy="7" r="4" />
        <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
        <path d="M16 3.13a4 4 0 0 1 0 7.75" />
      </svg>
    ),
  },
  {
    id: 'hours',
    label: 'Horarios',
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v5l3 3" strokeLinecap="round" />
      </svg>
    ),
  },
  {
    id: 'team',
    label: 'Equipo',
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
        <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
        <circle cx="9" cy="7" r="4" />
        <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
        <path d="M16 3.13a4 4 0 0 1 0 7.75" />
      </svg>
    ),
  },
  {
    id: 'tareas',
    label: 'Tareas',
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
        <path d="M9 11l3 3L22 4" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" strokeLinecap="round" />
      </svg>
    ),
  },
  {
    id: 'economy',
    label: 'Economía',
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
        <line x1="12" y1="1" x2="12" y2="23" strokeLinecap="round" />
        <path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" strokeLinecap="round" />
      </svg>
    ),
  },
];

const settingsTab = {
  id: 'settings',
  label: 'Configuración',
  icon: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </svg>
  ),
};

export function DashboardLayout({ children, currentTab = 'agenda' }: DashboardLayoutProps) {
  const { user, logout, role, sectionAccess } = useAuth();
  const navigate = useNavigate();
  const [sidebarOpen, setSidebarOpen] = React.useState(true);
  const [mobileMenuOpen, setMobileMenuOpen] = React.useState(false);
  const asideRef = React.useRef<HTMLElement>(null);

  // Con el drawer abierto, el gesto de "back" del sistema (botón Android /
  // swipe desde el borde en iOS) lo cierra en vez de navegar a otra URL.
  useModalBackGesture(mobileMenuOpen, () => setMobileMenuOpen(false));

  // Swipe horizontal hacia la izquierda sobre el drawer para cerrarlo.
  const [drawerDx, setDrawerDx] = React.useState(0);
  const [drawerDragging, setDrawerDragging] = React.useState(false);
  const drawerTouchX = React.useRef<number | null>(null);
  const drawerTouchY = React.useRef<number | null>(null);

  const onDrawerTouchStart = (e: React.TouchEvent) => {
    if (!mobileMenuOpen) return;
    drawerTouchX.current = e.touches[0].clientX;
    drawerTouchY.current = e.touches[0].clientY;
  };

  const onDrawerTouchMove = (e: React.TouchEvent) => {
    if (drawerTouchX.current === null || drawerTouchY.current === null || !mobileMenuOpen) return;
    const dx = e.touches[0].clientX - drawerTouchX.current;
    const dy = e.touches[0].clientY - drawerTouchY.current;
    // Solo swipes horizontales hacia la izquierda (cerrar el drawer).
    if (dx < -8 && Math.abs(dx) > Math.abs(dy)) {
      setDrawerDragging(true);
      setDrawerDx(Math.max(dx, -288));
    }
  };

  const onDrawerTouchEnd = () => {
    if (drawerTouchX.current === null) return;
    const closed = drawerDx < -70;
    drawerTouchX.current = null;
    drawerTouchY.current = null;
    setDrawerDragging(false);
    setDrawerDx(0);
    if (closed) setMobileMenuOpen(false);
  };

  // Sidebar links go through the nav guard so pages with unsaved changes
  // can intercept and confirm. Modifier-clicks keep their default behavior.
  const handleNavClick = (e: React.MouseEvent, to: string) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    guardedNavigate(() => {
      setMobileMenuOpen(false);
      navigate(to);
    });
  };

  // Expose the real sidebar width as --ed-sb-w so viewport-fixed elements
  // (e.g. the agenda's floating bar) can center over the content column
  // instead of the raw viewport. Follows the collapse animation too.
  React.useEffect(() => {
    const el = asideRef.current;
    if (!el) return;
    const sync = () => document.documentElement.style.setProperty('--ed-sb-w', `${el.offsetWidth}px`);
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // Si el dispositivo ya tenía activados los avisos, re-apuntar la
  // suscripción push al negocio activo (cambio de negocio, endpoint expirado…).
  // Es un no-op cuando nunca se activaron.
  const businessId = user?.businessId ?? null;
  React.useEffect(() => {
    if (businessId) void syncPushIfEnabled(businessId);
  }, [businessId]);

  const currentBusiness = user?.businesses?.find((b) => b.businessId === user.businessId);
  const brandLetter = (currentBusiness?.name ?? '').trim().charAt(0).toUpperCase() || 'N';

  // El menú respeta los permisos por sección (042): una sección en
  // "hidden" no aparece; el OWNER siempre ve todo.
  const visibleTabs = tabs.filter((tab) => canSeeSection(sectionAccess, role, tab.id));
  // Equipo y Economía quedan al final de la lista (arriba de Configuración),
  // separados del menú principal por una línea fina.
  const MAIN_TAB_IDS = ['agenda', 'subscriptions', 'services', 'clients', 'hours'];
  const mainTabs = visibleTabs.filter((tab) => MAIN_TAB_IDS.includes(tab.id));
  const secondaryTabs = visibleTabs.filter((tab) => !MAIN_TAB_IDS.includes(tab.id));

  const renderTab = (tab: (typeof tabs)[number]) => {
    const isActive = currentTab === tab.id;
    return (
      <Link
        key={tab.id}
        to={`/${tab.id}`}
        onClick={(e) => handleNavClick(e, `/${tab.id}`)}
        data-active={isActive}
        className="ed-nav-item"
        title={!sidebarOpen ? tab.label : undefined}
      >
        <span className="ed-nav-icon">{tab.icon}</span>
        <span className="ed-collapse-hide flex-1 truncate">{tab.label}</span>
      </Link>
    );
  };

  return (
    <div className="min-h-screen flex" style={{ background: 'var(--ed-paper)' }}>
      {/* Mobile overlay */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 bg-black/40 backdrop-blur-sm z-40 lg:hidden transition-opacity"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        ref={asideRef}
        data-collapsed={sidebarOpen ? undefined : 'true'}
        onTouchStart={onDrawerTouchStart}
        onTouchMove={onDrawerTouchMove}
        onTouchEnd={onDrawerTouchEnd}
        onTouchCancel={onDrawerTouchEnd}
        style={
          mobileMenuOpen && drawerDragging
            ? { transform: `translateX(${drawerDx}px)`, transition: 'none' }
            : undefined
        }
        className={`fixed lg:sticky top-0 left-0 h-screen z-50 flex flex-col ed-sidebar transition-all duration-300 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        {/* Logo section */}
        <div className="ed-sidebar-top">
          <button
            onClick={() => setSidebarOpen(!sidebarOpen)}
            className="ed-collapse-btn hidden lg:flex w-8 h-8 items-center justify-center rounded-lg transition-colors shrink-0"
            style={{ color: 'var(--ed-muted)' }}
            aria-label={sidebarOpen ? 'Colapsar sidebar' : 'Expandir sidebar'}
            onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--ed-surface)'; e.currentTarget.style.color = 'var(--ed-ink)'; }}
            onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = 'var(--ed-muted)'; }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              {sidebarOpen ? (
                <path d="M15 18l-6-6 6-6" strokeLinecap="round" strokeLinejoin="round" />
              ) : (
                <path d="M9 18l6-6-6-6" strokeLinecap="round" strokeLinejoin="round" />
              )}
            </svg>
          </button>
          <Link to="/" onClick={(e) => handleNavClick(e, '/')} className="flex items-center gap-3 min-w-0 flex-1">
            <div className="ed-wordmark"><span>{brandLetter}</span></div>
            <div className="ed-collapse-hide ed-brand-text" style={{ fontSize: 18 }}>
              <span className="ed-biz-name">{currentBusiness?.name ?? 'Negocio'}</span>
              <span className="ed-brand-small">Neudi<sup>&reg;</sup></span>
            </div>
          </Link>
        </div>

        {/* Business switcher — solo en móvil (drawer del hamburguesa).
            En desktop el switcher vive en la top bar, así el sidebar
            queda despejado y sin duplicados. */}
        <div className="ed-collapse-hide lg:hidden px-3 pt-4 pb-4 shrink-0" style={{ borderBottom: '1px solid var(--ed-hairline)' }}>
          <BusinessSwitcher fullWidth />
        </div>

        {/* Main navigation */}
        <nav className="flex-1 py-5 px-3 space-y-1 overflow-y-auto">
          <div className="ed-collapse-hide mb-2 px-3">
            <div className="ed-nav-label">Menú principal</div>
          </div>
          {mainTabs.map(renderTab)}
          {secondaryTabs.length > 0 && (
            <div className="pt-3 mt-3" style={{ borderTop: '1px solid var(--ed-hairline)' }}>
              {secondaryTabs.map(renderTab)}
            </div>
          )}
        </nav>

        {/* Settings */}
        <div className="ed-collapse-hide border-t px-3 py-3" style={{ borderColor: 'var(--ed-hairline)' }}>
          <Link
            to="/settings"
            onClick={(e) => handleNavClick(e, '/settings')}
            data-active={currentTab === 'settings'}
            className="ed-nav-item"
          >
            <span className="ed-nav-icon">{settingsTab.icon}</span>
            <span className="flex-1">{settingsTab.label}</span>
          </Link>
        </div>

        {/* User section */}
        <div className="px-3 py-3 shrink-0" style={{ borderTop: '1px solid var(--ed-hairline)' }}>
          <div className="ed-user-row flex items-center gap-3">
            <div className="ed-avatar">
              {user?.email.charAt(0).toUpperCase()}
            </div>
            <div className="ed-collapse-hide flex-1 min-w-0">
              <p className="text-sm font-semibold truncate" style={{ color: 'var(--ed-ink)' }}>{user?.businessName}</p>
              <p className="text-xs truncate" style={{ color: 'var(--ed-muted)' }}>{user?.email}</p>
            </div>
            <button
              onClick={async () => { await logout(); }}
              className="ed-collapse-hide flex items-center justify-center w-8 h-8 rounded-lg transition-colors shrink-0"
              style={{ background: 'var(--ed-surface)', color: 'var(--ed-muted)', border: '1px solid var(--ed-hairline)' }}
              aria-label="Cerrar sesión"
              onMouseEnter={(e) => { e.currentTarget.style.color = '#BE123C'; e.currentTarget.style.background = 'rgba(244,63,94,0.10)'; e.currentTarget.style.borderColor = 'rgba(244,63,94,0.32)'; }}
              onMouseLeave={(e) => { e.currentTarget.style.color = 'var(--ed-muted)'; e.currentTarget.style.background = 'var(--ed-surface)'; e.currentTarget.style.borderColor = 'var(--ed-hairline)'; }}
              title="Cerrar sesión"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                <polyline points="16,13 20,9 16,5" strokeLinecap="round" strokeLinejoin="round" />
                <line x1="20" y1="12" x2="8" y2="12" />
              </svg>
            </button>
          </div>
        </div>
      </aside>

      {/* Main content */}
      <main className="flex-1 min-w-0 flex flex-col">
        {/* Top bar (mobile) */}
        <header className="flex lg:hidden ed-topbar gap-3">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setMobileMenuOpen(true)}
              className="w-9 h-9 flex items-center justify-center rounded-lg transition-colors"
              style={{ color: 'var(--ed-ink-soft)' }}
              aria-label="Abrir menú"
              onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--ed-surface)'; }}
              onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M3 12h18M3 6h18M3 18h18" strokeLinecap="round" />
              </svg>
            </button>
            <Link to="/" onClick={(e) => handleNavClick(e, '/')} className="flex items-center gap-2 min-w-0">
              <div className="ed-wordmark" style={{ width: 28, height: 28, borderRadius: 9 }}>
                <span style={{ fontSize: 12 }}>{brandLetter}</span>
              </div>
              <div className="ed-brand-text" style={{ fontSize: 15 }}>
                <span className="ed-biz-name">{currentBusiness?.name ?? 'Negocio'}</span>
                <span className="ed-brand-small">Neudi<sup>&reg;</sup></span>
              </div>
            </Link>
          </div>
          <ThemeToggle variant="pill" />
          <SoundToggle />
        </header>

        {/* Top bar (desktop): la fecha a la izquierda; el selector de
            negocio pegado al selector de tema, a la derecha. */}
        <div className="hidden lg:flex items-center justify-between ed-topbar gap-4">
          <div className="text-xs font-medium capitalize" style={{ color: 'var(--ed-muted)' }}>
            {new Date().toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
          </div>
          <div className="flex items-center gap-3">
            <BusinessSwitcher />
            <ThemeToggle variant="pill" />
            <SoundToggle />
          </div>
        </div>

        {/* Page content */}
        <div className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl mx-auto w-full overflow-x-clip">
          <InvitationBanner />
          {children}
        </div>
      </main>
    </div>
  );
}
