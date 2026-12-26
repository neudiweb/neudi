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
    scanner
      .start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: { width: 240, height: 240 } },
        (text) => {
          if (stopped) return;
          const now = Date.now();
          if (text === lastRef.current.text && now - lastRef.current.at < 1500) return;
          lastRef.current = { text, at: now };
          onScan(text);
        },
        () => { /* frame sin código: ignorar */ }
      )
      .catch(() => setError('No se pudo abrir la cámara. Revisá los permisos del navegador.'));
    return () => {
      stopped = true;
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