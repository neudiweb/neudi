import * as React from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { getProduct } from '@/data/products';
import { playNotify } from '@/lib/uiSound';
import {
  getMyTeamInvitations,
  respondTeamInvitation,
  type MyTeamInvitation,
} from '@/services/teamService';

/**
 * Invitaciones de equipo (065): al llegar una, aparece un banner arriba
 * con sonido; a los segundos se guarda en una campanita (abajo a la
 * derecha, con contador) que se abre para ver el detalle y aceptar o
 * rechazar. El push del navegador (send-push, type team_invite) es el
 * canal extra cuando la app está cerrada.
 */

const COLLAPSE_MS = 5000;

export function InvitationBanner() {
  const { switchBusiness } = useAuth();
  const navigate = useNavigate();
  const [invites, setInvites] = React.useState<MyTeamInvitation[]>([]);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [error, setError] = React.useState('');
  // 'banner' = aviso arriba; 'bell' = minimizado a la campanita; 'panel' = abierto.
  const [mode, setMode] = React.useState<'banner' | 'bell' | 'panel'>('bell');
  const prevCount = React.useRef(0);

  const refresh = React.useCallback(async () => {
    const { invitations } = await getMyTeamInvitations();
    setInvites(invitations);
    // Sonido + banner solo cuando LLEGAN invitaciones nuevas (0 → n).
    if (invitations.length > prevCount.current && invitations.length > 0) {
      playNotify();
      setMode('banner');
    }
    prevCount.current = invitations.length;
  }, []);

  React.useEffect(() => {
    void refresh();
  }, [refresh]);

  // Se refresca cuando el dueño cancela desde Equipo, o el invitado
  // responde desde este mismo componente en otra pestaña/vista.
  React.useEffect(() => {
    const onChanged = () => void refresh();
    window.addEventListener('neudi:invitations-changed', onChanged);
    return () => window.removeEventListener('neudi:invitations-changed', onChanged);
  }, [refresh]);

  // El banner se minimiza solo a la campanita a los unos segundos.
  React.useEffect(() => {
    if (mode !== 'banner' || invites.length === 0) return;
    const t = window.setTimeout(() => setMode('bell'), COLLAPSE_MS);
    return () => window.clearTimeout(t);
  }, [mode, invites.length]);

  if (invites.length === 0) return null;

  const handle = async (inv: MyTeamInvitation, accept: boolean) => {
    setBusyId(inv.id);
    setError('');
    const { error: err } = await respondTeamInvitation(inv.id, accept);
    setBusyId(null);
    if (err) {
      setError(err);
      void refresh();
      return;
    }
    await refresh();
    // La página Equipo (si está montada) se entera para refrescar su lista.
    window.dispatchEvent(new Event('neudi:invitations-changed'));
    if (accept) {
      // Recién acá el negocio aparece en las listas: entrar a él.
      const r = await switchBusiness(inv.business_id);
      if (r?.error) navigate('/');
    }
  };

  const card = (inv: MyTeamInvitation) => {
    const product = getProduct(inv.product_code);
    return (
      <div
        key={inv.id}
        className="px-4 py-3 flex items-center gap-3"
        style={{ borderTop: '1px solid var(--ed-hairline)' }}
      >
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold truncate" style={{ color: 'var(--ed-ink)' }}>
            👥 {inv.business_name}
            <span
              className="ml-2 inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide align-middle"
              style={{ background: 'var(--ed-surface-hover)', color: 'var(--ed-ink-soft)' }}
            >
              {product?.shortName ?? inv.product_code}
            </span>
          </p>
          <p className="text-xs truncate mt-0.5" style={{ color: 'var(--ed-muted)' }}>
            Te invita {inv.inviter_name}
            {inv.member_title ? ` como ${inv.member_title}` : ''}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={busyId === inv.id}
            onClick={() => handle(inv, false)}
            className="px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors"
            style={{
              background: 'var(--ed-surface-hover)',
              color: 'var(--ed-ink-soft)',
              border: '1px solid var(--ed-hairline)',
            }}
          >
            Rechazar
          </button>
          <button
            type="button"
            disabled={busyId === inv.id}
            onClick={() => handle(inv, true)}
            className="px-3 py-1.5 rounded-xl text-xs font-semibold text-white transition-colors"
            style={{ background: 'var(--color-accent-fill)' }}
          >
            {busyId === inv.id ? '…' : 'Aceptar'}
          </button>
        </div>
      </div>
    );
  };

  const shellStyle: React.CSSProperties = {
    background: 'var(--ed-surface)',
    borderColor: 'var(--ed-hairline)',
  };

  // Campanita minimizada (abajo a la derecha, estilo notificación).
  if (mode === 'bell') {
    return (
      <button
        type="button"
        onClick={() => setMode('panel')}
        className="fixed bottom-5 right-5 z-[70] w-12 h-12 rounded-full shadow-lg flex items-center justify-center transition-transform active:scale-95"
        style={shellStyle}
        aria-label={`${invites.length} invitaciones de equipo`}
        title="Invitaciones de equipo"
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ color: 'var(--ed-ink)' }}>
          <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
          <path d="M13.73 21a2 2 0 0 1-3.46 0" />
        </svg>
        <span
          className="absolute -top-1 -right-1 min-w-[20px] h-5 px-1 rounded-full text-[11px] font-bold text-white flex items-center justify-center"
          style={{ background: 'var(--color-accent-fill, #f43f5e)' }}
        >
          {invites.length}
        </span>
      </button>
    );
  }

  // Banner arriba (llega recién) o panel abierto desde la campanita.
  return (
    <div className="fixed top-3 left-1/2 -translate-x-1/2 z-[70] w-[min(92vw,560px)]">
      <div className="rounded-2xl border shadow-lg overflow-hidden" style={shellStyle}>
        <div className="px-4 py-2.5 flex items-center gap-2" style={{ borderBottom: '1px solid var(--ed-hairline)' }}>
          <p className="text-sm font-bold flex-1" style={{ color: 'var(--ed-ink)' }}>
            Invitaciones de equipo
          </p>
          <button
            type="button"
            onClick={() => setMode('bell')}
            className="flex items-center justify-center w-7 h-7 rounded-lg transition-colors"
            style={{ color: 'var(--ed-muted)' }}
            aria-label="Minimizar"
            title="Minimizar"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
              <path d="M18 15l-6-6-6 6" />
            </svg>
          </button>
        </div>
        {invites.map(card)}
        {error && (
          <p className="px-4 py-2 text-xs" style={{ color: 'var(--color-danger-600, #BE123C)' }}>
            {error}
          </p>
        )}
        {mode === 'banner' && (
          <p className="px-4 py-2 text-[11px]" style={{ color: 'var(--ed-muted)' }}>
            Se minimiza a la campanita en unos segundos…
          </p>
        )}
      </div>
    </div>
  );
}