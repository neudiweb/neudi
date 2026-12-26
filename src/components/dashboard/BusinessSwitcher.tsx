import * as React from 'react';
import { useAuth } from '@/contexts/AuthContext';

export function BusinessSwitcher({ fullWidth = false }: { fullWidth?: boolean }) {
  const { user, switchBusiness, isLoading } = useAuth();
  const [isOpen, setIsOpen] = React.useState(false);
  const [isSwitching, setIsSwitching] = React.useState<string | null>(null);

  // En la interfaz de agenda nunca se listan negocios de almacenes como negocios
  // de agenda; queda una salida explícita ("Ir a Neudi Almacén") en el dropdown.
  const all = user?.businesses ?? [];
  const businesses = all.filter((b) => b.productCode !== 'almacenes');
  const almBiz = all.find((b) => b.productCode === 'almacenes');

  // Se muestra con 1 o más negocios: aunque el único sea el de otro (empleado),
  // desde acá se puede entrar a "Crear nuevo negocio" (link del footer).
  if (!user || all.length === 0 || (businesses.length === 0 && !almBiz)) return null;

  const current = user.businesses.find(
    (b) => b.businessId === user.businessId
  );

  const handleSwitch = async (businessId: string) => {
    setIsSwitching(businessId);
    // switchBusiness guarda la preferencia y navega a la interfaz del tipo
    // de negocio destino (mismo origen) o recarga si ya está ahí.
    await switchBusiness(businessId);
    setIsSwitching(null);
    setIsOpen(false);
  };

  const dropdownRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }
    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpen]);

  return (
    <div className="relative" ref={dropdownRef}>
      <button
        onClick={() => setIsOpen(!isOpen)}
        disabled={isLoading}
        className={`flex items-center gap-2 px-3 py-2 rounded-xl text-sm font-medium transition-all ${fullWidth ? 'w-full' : ''}`}
        style={{
          background: 'var(--ed-surface)',
          border: '1px solid var(--ed-hairline)',
          color: 'var(--ed-ink-soft)',
          boxShadow: 'var(--ed-shadow-sm)',
        }}
        aria-label="Cambiar negocio"
        aria-expanded={isOpen}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
          <polyline points="9 22 9 12 15 12 15 22" />
        </svg>
        <span className={`truncate ${fullWidth ? 'flex-1 min-w-0 text-left' : 'max-w-[100px] xl:max-w-[150px]'}`}>{current?.name || 'Negocio'}</span>
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={`flex-shrink-0 transition-transform ${isOpen ? 'rotate-180' : ''}`}>
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </button>

      {isOpen && (
        <>
          <div
            className={`absolute top-full left-0 mt-1.5 ${fullWidth ? 'w-full' : 'w-72'} rounded-xl shadow-xl z-50 overflow-hidden ed-modal-panel`}
            role="menu"
          >
            <div
              className="px-4 py-3"
              style={{ borderBottom: '1px solid var(--ed-hairline)', background: 'var(--ed-paper-deep)' }}
            >
              <p className="text-[10px] font-bold uppercase tracking-widest" style={{ color: 'var(--ed-muted)', fontFamily: 'var(--ed-font-mono)' }}>
                Mis negocios ({businesses.length})
              </p>
            </div>
            <div className="py-1.5 max-h-60 overflow-y-auto">
              {businesses.map((biz) => {
                const isActive = biz.businessId === user.businessId;
                const isSwitchingHere = isSwitching === biz.businessId;
                return (
                  <button
                    key={biz.businessId}
                    onClick={() => handleSwitch(biz.businessId)}
                    disabled={isSwitchingHere || isLoading}
                    className="w-full text-left px-4 py-3 text-sm flex items-center justify-between transition-all duration-150 disabled:opacity-50 disabled:cursor-not-allowed"
                    style={{
                      background: isActive ? 'var(--ed-accent-tint)' : 'transparent',
                      color: isActive ? 'var(--color-accent-ink)' : 'var(--ed-ink-soft)',
                    }}
                    role="menuitem"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{
                          background: isActive ? 'var(--color-accent-fill)' : 'var(--ed-hairline)',
                          boxShadow: isActive ? '0 0 0 3px var(--ed-accent-tint)' : 'none',
                        }}
                      />
                      <div className="min-w-0">
                        <p className="font-medium truncate">{biz.name}</p>
                        <p className="text-[11px] capitalize" style={{ color: 'var(--ed-muted)' }}>{biz.role.toLowerCase()}</p>
                      </div>
                    </div>
                    {isActive ? (
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" className="shrink-0" style={{ color: 'var(--color-accent-500)' }}>
                        <polyline points="20 6 9 17 4 12" />
                      </svg>
                    ) : isSwitchingHere ? (
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="shrink-0 animate-spin">
                        <path d="M21 12a9 9 0 11-6.219-8.56" />
                      </svg>
                    ) : null}
                  </button>
                );
              })}
            </div>

            {almBiz && (
              <div className="py-1.5" style={{ borderTop: '1px solid var(--ed-hairline)' }}>
                <button
                  type="button"
                  onClick={() => { setIsOpen(false); void switchBusiness(almBiz.businessId); }}
                  disabled={isSwitching === almBiz.businessId || isLoading}
                  className="w-full text-left px-4 py-2.5 text-sm font-medium"
                  style={{ color: 'var(--color-accent-600)', background: 'transparent', border: 'none', cursor: 'pointer' }}
                >
                  Ir a Neudi Almacén ({almBiz.name})
                </button>
              </div>
            )}

            <div
              className="px-4 py-3"
              style={{ borderTop: '1px solid var(--ed-hairline)', background: 'var(--ed-paper-deep)' }}
            >
              <a
                href="/onboarding"
                className="flex items-center gap-2 text-sm font-medium transition-colors hover:opacity-80"
                style={{ color: 'var(--color-accent-600)' }}
                onClick={() => setIsOpen(false)}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="12" y1="5" x2="12" y2="19" />
                  <line x1="5" y1="12" x2="19" y2="12" />
                </svg>
                Crear nuevo negocio
              </a>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
