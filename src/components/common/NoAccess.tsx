import { DashboardLayout } from '@/components/layout/DashboardLayout';

/**
 * Guardia de página para secciones ocultas (042): si el miembro entró
 * por URL a una sección sin acceso, ve esto en vez del contenido.
 */
export function NoAccess({ sectionLabel, currentTab }: { sectionLabel: string; currentTab: string }) {
  return (
    <DashboardLayout currentTab={currentTab}>
      <div className="max-w-md mx-auto text-center py-20">
        <div
          className="w-16 h-16 rounded-2xl flex items-center justify-center mx-auto mb-5"
          style={{ background: 'var(--ed-surface-hover)', color: 'var(--ed-muted)' }}
        >
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
            <path d="M7 11V7a5 5 0 0 1 10 0v4" />
          </svg>
        </div>
        <h1 className="text-xl font-bold" style={{ color: 'var(--ed-ink)' }}>Sin acceso</h1>
        <p className="text-sm mt-2 leading-relaxed" style={{ color: 'var(--ed-muted)' }}>
          La sección {sectionLabel} no está habilitada para tu usuario. Pedile al propietario
          que te dé acceso si la necesitás.
        </p>
      </div>
    </DashboardLayout>
  );
}