import * as React from 'react';
import { Html5Qrcode } from 'html5-qrcode';

/**
 * Escáner de cámara (QR / código de barras 1D) vía html5-qrcode.
 * Al detectar un código lo manda al mismo pipeline que la pistola.
 */
export function ScannerModal({ onScan, onClose }: { onScan: (text: string) => void; onClose: () => void }) {
  const lastRef = React.useRef<{ text: string; at: number }>({ text: '', at: 0 });
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    const scanner = new Html5Qrcode('al-scanner-region');
    let stopped = false;
    // Autofoco continuo (Android/Galaxy): html5-qrcode no expone focusMode,
    // se aplica directo al track del video despues de arrancar.
    const applyFocus = async () => {
      const video = document.getElementById('al-scanner-region')?.querySelector('video') as HTMLVideoElement | null;
      const track = (video?.srcObject as MediaStream | null)?.getVideoTracks?.()[0];
      if (!track) return;
      try {
        await track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] as any });
      } catch {
        try {
          await track.applyConstraints({ advanced: [{ focusMode: 'auto' }] as any });
        } catch { /* el track nosoporta focusMode */ }
      }
    };
    scanner
      .start(
        { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } },
        { fps: 15, qrbox: { width: 300, height: 300 } },
        (text) => {
          if (stopped) return;
          const now = Date.now();
          if (text === lastRef.current.text && now - lastRef.current.at < 1500) return;
          lastRef.current = { text, at: now };
          onScan(text);
        },
        () => { /* frame sin código: ignorar */ }
      )
      .then(() => { void applyFocus(); })
      .catch(() => setError('No se pudo abrir la cámara. Revisá los permisos del navegador.'));
    const onTap = () => { void applyFocus(); };
    document.getElementById('al-scanner-region')?.addEventListener('click', onTap);
    return () => {
      stopped = true;
      document.getElementById('al-scanner-region')?.removeEventListener('click', onTap);
      scanner.stop().catch(() => { /* ya estaba parada */ });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="al-modal-backdrop al-no-print" role="dialog" aria-label="Escáner de cámara">
      <div className="al-modal">
        <div className="al-modal-head">
          <h3>Escáner de cámara</h3>
          <button type="button" onClick={onClose} aria-label="Cerrar escáner">✕</button>
        </div>
        <div id="al-scanner-region" className="al-scanner-region" />
        {error && <p className="al-err">{error}</p>}
        <p className="al-hint">Aproximá el código al recuadro. Se carga solo en la caja.</p>
        <button type="button" className="al-btn al-btn-ghost" onClick={onClose}>Cerrar</button>
      </div>
    </div>
  );
}