import * as React from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import {
  getMyTeamInvitations,
  respondTeamInvitation,
  type MyTeamInvitation,
} from '@/services/teamService';

/**
 * Banner de invitaciones de equipo (065): pendiente dirigidas al usuario
 * logueado, con Aceptar / Rechazar. Fijo arriba del todo, así se monta
 * igual en el dashboard (agenda) y en el POS — el push del navegador
 * (send-push, type team_invite) es el canal extra.
 */
export function InvitationBanner() {
  const { switchBusiness } = useAuth();
  const navigate = useNavigate();
  const [invites, setInvites] = React.useState<MyTeamInvitation[]>([]);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [error, setError] = React.useState('');

  const refresh = React.useCallback(async () => {
    const { invitations } = await getMyTeamInvitations();
    setInvites(invitations);
  }, []);

  React.useEffect(() => {
    void refresh();
  }, [refresh]);

  // Se refresca cuando el dueño cancela desde la página Equipo.
  React.useEffect(() => {
    const onChanged = () => void refresh();
    window.addEventListener('neudi:invitations-changed', onChanged);
    return () => window.removeEventListener('neudi:invitations-changed', onChanged);
  }, [refresh]);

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

  return (
    <div className="fixed top-3 left-1/2 -translate-x-1/2 z-[70] w-[min(92vw,560px)] space-y-2">
      {invites.map((inv) => (
        <div
          key={inv.id}
          className="rounded-2xl border shadow-lg px-4 py-3 flex items-center gap-3 flex-wrap"
          style={{
            background: 'var(--ed-surface)',
            borderColor: 'var(--ed-hairline)',
          }}
        >
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold" style={{ color: 'var(--ed-ink)' }}>
              👥 {inv.business_name} te invita al equipo
            </p>
            <p className="text-xs truncate" style={{ color: 'var(--ed-muted)' }}>
              {inv.inviter_name}
              {inv.member_title ? ` · ${inv.member_title}` : ''}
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
      ))}
      {error && (
        <p className="text-xs text-center" style={{ color: 'var(--color-danger-600, #BE123C)' }}>
          {error}
        </p>
      )}
    </div>
  );
}