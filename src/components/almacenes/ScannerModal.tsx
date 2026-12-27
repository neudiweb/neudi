import * as React from 'react';
import { Html5Qrcode } from 'html5-qrcode';

/**
 * Escáner de cámara (QR / código de barras 1D) vía html5-qrcode.
 * Android (ej. Galaxy S23): si los constraints ricas fallan, reintenta
 * con { facingMode: 'environment' } pelado y fuerza autofocus continuo.
 * Al detectar un código lo manda al mismo pipeline que la pistola.
 */
export function ScannerModal({ onScan, onClose }: { onScan: (text: string) => void; onClose: () => void }) {
  const lastRef = React.useRef<{ text: string; at: number }>({ text: '', at: 0 });
  const [error, setError] = React.useState<string | null>(null);
  const [attempt, setAttempt] = React.useState(0);

  React.useEffect(() => {
    // limpiamos la región para que un reintento no herede un <video> viejo (pantalla en blanco)
    const regionEl = document.getElementById('al-scanner-region');
    if (regionEl) regionEl.innerHTML = '';
    const scanner = new Html5Qrcode('al-scanner-region');
    let stopped = false;
    const cfg = { fps: 15, qrbox: { width: 300, height: 300 } };
    const onOk = (text: string) => {
      if (stopped) return;
      const now = Date.now();
      if (text === lastRef.current.text && now - lastRef.current.at < 1500) return;
      lastRef.current = { text, at: now };
      onScan(text);
    };
    const applyFocus = async () => {
      const video = document.getElementById('al-scanner-region')?.querySelector('video') as HTMLVideoElement | null;
      const track = (video?.srcObject as MediaStream | null)?.getVideoTracks?.()[0];
      if (!track) return;
      try {
        await track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] as any });
      } catch {
        try {
          await track.applyConstraints({ advanced: [{ focusMode: 'auto' }] as any });
        } catch { /* el track no soporta focusMode */ }
      }
    };
    const start = async () => {
      try {
        await scanner.start({ facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } }, cfg, onOk, () => {});
      } catch {
        try {
          await scanner.start({ facingMode: 'environment' }, cfg, onOk, () => {});
        } catch {
          try {
            await scanner.start({ video: true } as any, cfg, onOk, () => {});
          } catch {
            if (!stopped) setError('No se pudo abrir la cámara. Revisá los permisos del navegador y reintentá.');
          }
        }
      }
      void applyFocus();
    };
    void start();
    const onTap = () => { void applyFocus(); };
    document.getElementById('al-scanner-region')?.addEventListener('click', onTap);
    return () => {
      stopped = true;
      document.getElementById('al-scanner-region')?.removeEventListener('click', onTap);
      scanner.stop().catch(() => { /* ya estaba parada */ });
      if (regionEl) regionEl.innerHTML = '';
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  return (
    <div className="al-modal-backdrop al-no-print" role="dialog" aria-label="Escáner de cámara">
      <div className="al-modal">
        <div className="al-modal-head">
          <h3>Escáner de cámara</h3>
          <button type="button" onClick={onClose} aria-label="Cerrar escáner">✕</button>
        </div>
        <div id="al-scanner-region" className="al-scanner-region" />
        {error && (
          <div>
            <p className="al-err">{error}</p>
            <button type="button" className="al-btn" onClick={() => { setError(null); setAttempt((a) => a + 1); }}>
              Reintentar
            </button>
          </div>
        )}
        <p className="al-hint">Aproximá el código al recuadro (o tocá la imagen para enfocar). Se carga solo en la caja.</p>
        <button type="button" className="al-btn al-btn-ghost" onClick={onClose}>Cerrar</button>
      </div>
    </div>
  );
}