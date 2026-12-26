import * as React from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';

/**
 * Neudi Almacenes — entrada del módulo (Fase F2).
 * vive en el subdominio almacenes.neudiweb.com (mismo build que agenda).
 * Por ahora es un marcador de posición: la caja, el escáner y el stock
 * llegan en las fases F3/F4.
 */
export function AlmacenesPage() {
  const { user, logout, switchBusiness } = useAuth();

  const businesses = user?.businesses ?? [];
  const activeBiz = businesses.find((b) => b.businessId === user?.businessId);
  const almacenesBiz = businesses.find((b) => b.productCode === 'almacenes');
  const biz = almacenesBiz ?? activeBiz;

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-[var(--color-bg-primary)] via-[var(--color-bg-surface)] to-accent-50/30 px-4 py-8">
      <div className="w-full max-w-md">
        <div className="text-center mb-8">
          <h1 className="text-2xl font-bold tracking-tight text-[var(--color-text-primary)]">
            Neudi Almacenes
          </h1>
          <p className="text-sm text-[var(--color-text-secondary)] mt-1">
            Punto de venta con escáner de código de barras y QR
          </p>
        </div>

        <div className="bg-[var(--color-bg-surface)] border border-[var(--color-border-primary)] rounded-xl shadow-sm p-6 sm:p-8 space-y-5">
          {biz ? (
            <div className="text-center space-y-1">
              <p className="text-lg font-semibold text-[var(--color-text-primary)]">{biz.name}</p>
              <p className="text-sm text-[var(--color-text-secondary)]">
                {biz.productCode === 'almacenes' ? 'Negocio Almacenes' : 'Todavía no tenés un negocio Almacenes'}
              </p>
            </div>
          ) : (
            <p className="text-sm text-center text-[var(--color-text-secondary)]">
              Creá tu negocio Almacenes desde el panel de Neudi.
            </p>
          )}

          <div className="border-t border-[var(--color-border-primary)] pt-4 space-y-2">
            <p className="text-xs font-medium text-[var(--color-text-secondary)] uppercase tracking-wider">
              En construcción
            </p>
            <ul className="text-sm text-[var(--color-text-secondary)] space-y-1.5">
              <li>· Caja con escáner (pistola y cámara QR)</li>
              <li>· Catálogo global por código de barras</li>
              <li>· Stock por negocio y cobros</li>
              <li>· Funciona con y sin internet</li>
            </ul>
          </div>

          {businesses.length > 1 && (
            <div className="space-y-2 border-t border-[var(--color-border-primary)] pt-4">
              <p className="text-xs font-medium text-[var(--color-text-secondary)] uppercase tracking-wider">
                Mis negocios
              </p>
              <div className="flex flex-col gap-2">
                {businesses.map((b) => {
                  const isCurrent = b.businessId === user?.businessId;
                  return (
                    <button
                      key={b.businessId}
                      type="button"
                      disabled={isCurrent}
                      onClick={() => void switchBusiness(b.businessId)}
                      className={
                        'flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5 text-left text-sm transition-colors ' +
                        (isCurrent
                          ? 'border-accent-500 bg-accent-500/10 text-[var(--color-text-primary)] cursor-default'
                          : 'border-[var(--color-border-primary)] hover:border-accent-500/50 text-[var(--color-text-primary)]')
                      }
                    >
                      <span className="truncate font-medium">{b.name}</span>
                      <span className="shrink-0 text-xs text-[var(--color-text-secondary)]">
                        {b.productCode === 'almacenes' ? 'Almacenes' : 'Agenda'}
                        {isCurrent ? ' · actual' : ''}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="pt-2">
            <button
              type="button"
              onClick={() => logout()}
              className="w-full text-sm text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] py-2 transition-colors"
            >
              Cerrar sesión
            </button>
          </div>
        </div>

        <p className="text-center text-xs text-[var(--color-text-secondary)] mt-4">
          <Link to="/" className="hover:text-[var(--color-text-primary)] transition-colors">
            neudiweb.com
          </Link>
        </p>
      </div>
    </div>
  );
}