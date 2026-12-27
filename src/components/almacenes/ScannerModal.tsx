import * as React from 'react';

/**
 * Escáner de cámara (QR / código de barras 1D) con getUserMedia + BarcodeDetector.
 * Evita html5-qrcode (su inyección de DOM fallaba en Android/PWA y dejaba la
 * pantalla en blanco al reintentar). Si el navegador no soporta BarcodeDetector
 * avisa y se usa el campo de scan manual.
 */
export function ScannerModal({ onScan, onClose }: { onScan: (text: string) => void; onClose: () => void }) {
  const videoRef = React.useRef<HTMLVideoElement | null>(null);
  const lastRef = React.useRef<{ text: string; at: number }>({ text: '', at: 0 });
  const [error, setError] = React.useState<string | null>(null);
  const [supported, setSupported] = React.useState(true);
  const [attempt, setAttempt] = React.useState(0);

  React.useEffect(() => {
    let stream: MediaStream | null = null;
    let timer: number | null = null;
    let stopped = false;

    const start = async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      } catch {
        try {
          stream = await navigator.mediaDevices.getUserMedia({ video: true });
        } catch {
          if (!stopped) setError('No se pudo abrir la cámara. Revisá los permisos del navegador y reintentá.');
          return;
        }
      }
      if (stopped) { stream.getTracks().forEach((t) => t.stop()); return; }
      const v = videoRef.current;
      if (v) { v.srcObject = stream; await v.play().catch(() => { /* autoplay */ }); }

      const Detector = (window as unknown as { BarcodeDetector?: new (o?: unknown) => { detect: (src: HTMLVideoElement) => Promise<{ rawValue: string }[]> } }).BarcodeDetector;
      if (!Detector) { setSupported(false); return; }
      const det = new Detector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'qr_code'] });
      timer = window.setInterval(() => {
        if (stopped || !videoRef.current || videoRef.current.readyState < 2) return;
        void det.detect(videoRef.current).then((codes) => {
          if (!codes.length) return;
          const text = codes[0].rawValue;
          const now = Date.now();
          if (text !== lastRef.current.text || now - lastRef.current.at >= 1500) {
            lastRef.current = { text, at: now };
            onScan(text);
          }
        }).catch(() => { /* frame sin código */ });
      }, 250);
    };
    void start();

    return () => {
      stopped = true;
      if (timer) window.clearInterval(timer);
      if (stream) stream.getTracks().forEach((t) => t.stop());
    };
  }, [attempt, onScan]);

  return (
    <div className="al-modal-backdrop al-no-print" role="dialog" aria-label="Escáner de cámara">
      <div className="al-modal">
        <div className="al-modal-head">
          <h3>Escáner de cámara</h3>
          <button type="button" onClick={onClose} aria-label="Cerrar escáner">✕</button>
        </div>
        <video ref={videoRef} playsInline muted className="al-scanner-video" />
        {error && (
          <div>
            <p className="al-err">{error}</p>
            <button type="button" className="al-btn" onClick={() => { setError(null); setSupported(true); setAttempt((a) => a + 1); }}>
              Reintentar
            </button>
          </div>
        )}
        {!supported && !error && (
          <p className="al-hint">Tu navegador no soporta la detección automática; escribí el código en el campo de scan.</p>
        )}
        <p className="al-hint">Aproximá el código a la cámara. Se carga solo en la caja.</p>
        <button type="button" className="al-btn al-btn-ghost" onClick={onClose}>Cerrar</button>
      </div>
    </div>
  );
}