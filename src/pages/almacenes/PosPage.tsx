import * as React from 'react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { usePos, type ReceiptInfo } from '@/lib/almacenes/usePos';
import { idb, type BPCacheRow } from '@/lib/almacenes/db';
import { ScannerModal } from '@/components/almacenes/ScannerModal';
import { InvitationBanner } from '@/components/common/InvitationBanner';
import { Menu, Moon, Sun, X, RefreshCw, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Trash2, LayoutGrid, List, Camera, Pencil, Receipt, Volume2, VolumeX } from 'lucide-react';
import { isUiSoundEnabled, setUiSoundEnabled, playClick, playCheckout } from '@/lib/uiSound';
import { visibleBusinesses } from '@/lib/hiddenBusinesses';
import { TodosBoard } from '@/pages/TodosPage';
import * as XLSX from 'xlsx';
import './pos.css';

type Tab = 'caja' | 'stock' | 'ventas' | 'clientes' | 'reportes' | 'equipo' | 'tareas';

/** Busqueda insensible a acentos y mayúsculas/minúsculas */
const normTxt = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

interface ReceiptLine {
  nombre: string;
  cantidad: number;
  precio_unit: number;
  subtotal: number;
}

interface ReceiptData {
  fecha: string;
  negocio: string;
  cliente: string;
  method: string;
  lines: ReceiptLine[];
  subtotal: number;
  descuento: number;
  total: number;
  pagado: number;
  offline: boolean;
  till?: number;
}

interface SaleRow {
  id: string;
  created_at: string;
  total: number;
  payment_method: string;
  customer_name: string;
  status: string;
  till?: number;
  voided_at?: string | null;
  void_reason?: string | null;
  voided_by?: string | null;
}

interface StockAdjRow {
  id: string;
  product_name: string;
  old_quantity: number;
  new_quantity: number;
  reason: string;
  user_name: string;
  created_at: string;
}

interface ShiftRow {
  id: string;
  opened_at: string;
  opening_float: number;
  till?: number;
  user_id?: string;
}

interface MemberRow {
  user_id: string;
  full_name: string;
  email: string;
  role: 'OWNER' | 'ADMIN' | 'STAFF';
  created_at: string;
}

interface ReportShiftRow {
  id: string;
  till: number;
  opened_at: string;
  closed_at: string | null;
  opening_float: number;
  expected_cash: number;
  counted_cash: number | null;
  difference: number | null;
  total_sales: number;
  sales_count: number;
}

interface ReportSaleRow {
  id: string;
  created_at: string;
  till: number;
  total: number;
  payment_method: string;
  customer_name: string | null;
}

interface SaleLineRow {
  nombre: string;
  cantidad: number;
  precio: number;
  subtotal: number;
}

interface ReportMoveRow {
  shift_id: string;
  kind: 'in' | 'out';
  amount: number;
}

interface ImportRow {
  codigo: string;
  nombre: string;
  marca: string;
  presentacion: string;
  precio: string;
  costo: string;
  stock: string;
  stock_minimo: string;
}

interface CustomerRow {
  id: string;
  name: string;
}

interface BalanceRow {
  customer_id: string;
  name: string;
  debt: number;
  last_at: string | null;
}

interface ParkedCart {
  id: string;
  till: number;
  savedAt: string;
  items: { product_id: string; codigo: string; nombre: string; precio: number; cantidad: number }[];
}

interface CloseReport {
  expected: number;
  counted: number;
  difference: number;
  cash_sales: number;
  transfer_sales: number;
  card_sales: number;
  fiado_sales: number;
  total_sales: number;
  sales_count: number;
  movements_in: number;
  movements_out: number;
}

const fmtARS = (n: number) => '$' + n.toLocaleString('es-AR', { maximumFractionDigits: 0 });
const fmtFecha = (iso: string) => new Date(iso).toLocaleString('es-AR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

const SECTIONS = ['stock', 'ventas', 'clientes', 'reportes', 'equipo'] as const;

// Selector de día propio (el date nativo del navegador se ve mal y no hay que usarlo)
function DayPicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [open, setOpen] = React.useState(false);
  const [month, setMonth] = React.useState(value.slice(0, 7));
  React.useEffect(() => setMonth(value.slice(0, 7)), [value]);
  const yy = Number(month.slice(0, 4));
  const mm = Number(month.slice(5, 7));
  const pad = (new Date(yy, mm - 1, 1).getDay() + 6) % 7;
  const dim = new Date(yy, mm, 0).getDate();
  const cells: (number | null)[] = [
    ...Array.from({ length: pad }, () => null),
    ...Array.from({ length: dim }, (_, i) => i + 1),
  ];
  const shift = (d: number) => {
    const dt = new Date(yy, mm - 1 + d, 1);
    setMonth(`${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`);
  };
  const monthName = new Date(yy, mm - 1, 1).toLocaleDateString('es-AR', { month: 'long', year: 'numeric' });
  return (
    <div className="al-dp">
      <button type="button" className="al-btn al-dp-btn" onClick={() => setOpen((v) => !v)} aria-label="Elegir día">
        {value.split('-').reverse().join('/')}
      </button>
      {open && (
        <div className="al-dp-pop al-no-print">
          <div className="al-dp-head">
            <button type="button" onClick={() => shift(-1)} aria-label="Mes anterior"><ChevronLeft size={14} /></button>
            <strong>{monthName}</strong>
            <button type="button" onClick={() => shift(1)} aria-label="Mes siguiente"><ChevronRight size={14} /></button>
          </div>
          <div className="al-dp-grid">
            {['lu', 'ma', 'mi', 'ju', 'vi', 'sa', 'do'].map((d) => (
              <span key={d} className="al-dp-dow">{d}</span>
            ))}
            {cells.map((c, i) =>
              c === null ? (
                <span key={`p${i}`} />
              ) : (
                <button
                  key={c}
                  type="button"
                  className={`al-dp-day ${value === `${month}-${String(c).padStart(2, '0')}` ? 'al-dp-active' : ''}`}
                  onClick={() => { onChange(`${month}-${String(c).padStart(2, '0')}`); setOpen(false); }}
                >
                  {c}
                </button>
              )
            )}
          </div>
          <div className="al-dp-foot">
            <button type="button" onClick={() => setOpen(false)}>Cerrar</button>
            <button type="button" onClick={() => {
              const t = new Date();
              onChange(`${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`);
              setOpen(false);
            }}>Hoy</button>
          </div>
        </div>
      )}
    </div>
  );
}

export function PosPage() {
  const { user, logout } = useAuth();
  const businesses = visibleBusinesses(user?.id, user?.businesses ?? []);
  const almBiz = businesses.find((b) => b.businessId === user?.businessId);
  const businessId = almBiz?.businessId ?? null;
  const pos = usePos(businessId);

  // ?tareas=1 abre el tablero al entrar (redirección desde /tareas)
  const [tab, setTab] = React.useState<Tab>(() =>
    new URLSearchParams(window.location.search).has('tareas') ? 'tareas' : 'caja',
  );
  const [scan, setScan] = React.useState('');

  const [method, setMethod] = React.useState('efectivo');
  const [pagado, setPagado] = React.useState('');
  const [descuento, setDescuento] = React.useState('');
  const [cliente, setCliente] = React.useState('');
  const [sales, setSales] = React.useState<SaleRow[]>([]);
  const [receipt, setReceipt] = React.useState<ReceiptData | null>(null);
  const [scannerOpen, setScannerOpen] = React.useState(false);
  const [shift, setShift] = React.useState<ShiftRow | null>(null);
  const [openShifts, setOpenShifts] = React.useState<Record<number, ShiftRow>>({});
  const [shiftNames, setShiftNames] = React.useState<Record<string, string>>({});
  const [voidForm, setVoidForm] = React.useState<{ saleId: string; reason: string } | null>(null);
  const [parked, setParked] = React.useState<ParkedCart[]>(() => {
    try { return JSON.parse(window.localStorage.getItem('al-parked') ?? '[]') as ParkedCart[]; } catch { return []; }
  });
  const [parkOpen, setParkOpen] = React.useState(false);
  const [selProds, setSelProds] = React.useState<string[]>([]);
  const [cartOpen, setCartOpen] = React.useState(true);
  const [keypadOpen, setKeypadOpen] = React.useState<boolean>(() => {
    try {
      const v = window.localStorage.getItem('al-keypad');
      return v === null ? window.innerWidth >= 900 : v === '1';
    } catch { return window.innerWidth >= 900; }
  });
  const [splitView, setSplitView] = React.useState<boolean>(() => {
    try { return window.localStorage.getItem('al-split') === '1'; } catch { return false; }
  });
  const [numTarget, setNumTarget] = React.useState<'pagado' | 'descuento' | 'cantidad'>('pagado');
  const [selectedLine, setSelectedLine] = React.useState<string | null>(null);
  const [qtyBuf, setQtyBuf] = React.useState('');
  const [till, setTill] = React.useState(1);
  const [sidebarOpen, setSidebarOpen] = React.useState<boolean>(() => {
    // en mobile el drawer siempre arranca cerrado (no heredamos la preferencia desktop)
    if (typeof window !== 'undefined' && window.innerWidth < 900) return false;
    try {
      const v = window.localStorage.getItem('al-sidebar');
      if (v !== null) return v === '1';
    } catch { /* storage no disponible */ }
    return true;
  });
  React.useEffect(() => {
    const mq = window.matchMedia('(max-width: 899px)');
    const onChange = () => { if (mq.matches) setSidebarOpen(false); };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  const toggleSidebar = React.useCallback(() => {
    setSidebarOpen((v) => {
      const n = !v;
      try { window.localStorage.setItem('al-sidebar', n ? '1' : '0'); } catch { /* ignore */ }
      return n;
    });
  }, []);
  const [theme, setTheme] = React.useState<'light' | 'dark'>(() => {
    try {
      const v = window.localStorage.getItem('al-theme');
      if (v === 'dark' || v === 'light') return v;
    } catch { /* storage no disponible */ }
    return 'light';
  });
  React.useEffect(() => {
    try { window.localStorage.setItem('al-theme', theme); } catch { /* ignore */ }
  }, [theme]);
  const [soundOn, setSoundOn] = React.useState<boolean>(() => isUiSoundEnabled());
  const [bizDropOpen, setBizDropOpen] = React.useState(false);
  const syncSwitch = React.useCallback((b: { businessId: string; productCode: string }) => {
    // preferencia + navegacion sincronicas (evita rebote de TypeHostRedirect)
    try {
      if (user?.id) window.localStorage.setItem(`selectedBusinessId:${user.id}`, b.businessId);
      window.sessionStorage.setItem('selectedBusinessId', b.businessId);
    } catch { /* storage no disponible */ }
    window.location.href = b.productCode === 'almacenes' ? '/almacenes' : '/agenda';
  }, [user]);
  const [members, setMembers] = React.useState<MemberRow[]>([]);
  const [memberForm, setMemberForm] = React.useState<{ email: string; role: 'STAFF' | 'ADMIN' } | null>(null);
  const [permsMap, setPermsMap] = React.useState<Record<string, string[] | null>>({});
  const localToday = React.useMemo(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }, []);
  const [reportDay, setReportDay] = React.useState(() => localToday);
  const [reportSales, setReportSales] = React.useState<ReportSaleRow[]>([]);
  const [reportVoided, setReportVoided] = React.useState<{ count: number; total: number }>({ count: 0, total: 0 });
  const [reportShifts, setReportShifts] = React.useState<ReportShiftRow[]>([]);
  const [reportMoves, setReportMoves] = React.useState<ReportMoveRow[]>([]);
  const [customers, setCustomers] = React.useState<CustomerRow[]>([]);
  const [balances, setBalances] = React.useState<BalanceRow[]>([]);
  const [openForm, setOpenForm] = React.useState<{ float: string } | null>(null);
  const [movForm, setMovForm] = React.useState<{ kind: 'in' | 'out'; amount: string; reason: string } | null>(null);
  const [closeForm, setCloseForm] = React.useState<{ counted: string } | null>(null);
  const [closeDays, setCloseDays] = React.useState<{ day: string; count: number; total: number }[]>([]);
  const [closeReport, setCloseReport] = React.useState<CloseReport | null>(null);
  const [payForm, setPayForm] = React.useState<{ customer: BalanceRow; amount: string } | null>(null);
  const [importOpen, setImportOpen] = React.useState(false);
  const [exportOpen, setExportOpen] = React.useState(false);
  const [exportScope, setExportScope] = React.useState<'productos' | 'reporte'>('productos');
  const [importRows, setImportRows] = React.useState<ImportRow[]>([]);
  const [importZeroStock, setImportZeroStock] = React.useState(false);
  const [stockSearch, setStockSearch] = React.useState('');
  const [stockSort, setStockSort] = React.useState<{ key: 'nombre' | 'precio' | 'stock'; dir: 1 | -1 }>({ key: 'nombre', dir: 1 });
  const stockScanRef = React.useRef<HTMLInputElement>(null);
  const [todayStats, setTodayStats] = React.useState<{ count: number; total: number; byMethod: Record<string, number> } | null>(null);
  const [openSaleId, setOpenSaleId] = React.useState<string | null>(null);
  const [saleLines, setSaleLines] = React.useState<Record<string, SaleLineRow[]>>({});
  const [saleLinesLoading, setSaleLinesLoading] = React.useState<string | null>(null);
  const [ventasView, setVentasView] = React.useState<'activas' | 'historial'>('activas');
  const [stockView, setStockView] = React.useState<'lista' | 'historial'>('lista');
  const [stockAdj, setStockAdj] = React.useState<StockAdjRow[]>([]);
  const [prodView, setProdView] = React.useState<'grid' | 'lista'>(() => {
    try { return (window.localStorage.getItem('al-prodview') as 'grid' | 'lista') || 'grid'; } catch { return 'grid'; }
  });
  React.useEffect(() => { try { window.localStorage.setItem('al-prodview', prodView); } catch { /* ignore */ } }, [prodView]);
  const memberNames = React.useMemo(() => {
    const m: Record<string, string> = {};
    for (const x of members) m[x.user_id] = x.full_name || x.email;
    return m;
  }, [members]);
  const [ventasSort, setVentasSort] = React.useState<{ key: 'fecha' | 'caja' | 'metodo' | 'total'; dir: 1 | -1 }>({ key: 'fecha', dir: -1 });
  const shownSales = React.useMemo(() => {
    const base = ventasView === 'historial' ? sales.filter((s) => s.status === 'voided') : sales.filter((s) => s.status !== 'voided');
    const { key, dir } = ventasSort;
    return [...base].sort((a, b) => {
      if (key === 'fecha') return (a.created_at ?? '').localeCompare(b.created_at ?? '') * dir;
      if (key === 'caja') return ((a.till ?? 1) - (b.till ?? 1)) * dir;
      if (key === 'metodo') return String(a.payment_method ?? '').localeCompare(String(b.payment_method ?? ''), 'es') * dir;
      return (Number(a.total) - Number(b.total)) * dir;
    });
  }, [sales, ventasView, ventasSort]);
  const [addForm, setAddForm] = React.useState<{ codigo: string; nombre: string; marca: string; precio: string; stock: string } | null>(null);
  const [adjustForm, setAdjustForm] = React.useState<{ product: BPCacheRow; cantidad: string; motivo: string } | null>(null);
  const scanRef = React.useRef<HTMLInputElement>(null);

  const subtotal = pos.cart.reduce((s, l) => s + l.product.precio * l.cantidad, 0);
  const desc = Number(descuento) || 0;
  const total = Math.max(0, subtotal - desc);

  const filtered = React.useMemo(() => {
    const q = normTxt(scan.trim());
    const list = pos.products.filter((p) => p.activo);
    if (!q) return list;
    return list.filter((p) => normTxt(p.nombre).includes(q) || p.codigo.includes(q) || p.codigo_interno.includes(q));
  }, [pos.products, scan]);

  // Líneas del carrito en un solo lugar: en modo normal van dentro del panel
  // del carrito; en modo dividido, en la columna izquierda (arriba de los
  // productos, mitad y mitad).
  const renderCartLines = () => (
    <>
      {pos.cart.length === 0 && <p className="al-hint">Escaneá un código o tocá un producto.</p>}
      <div className="al-cart-lines">
        {cartOpen && pos.cart.map((l) => (
          <div
            key={l.product.id}
            className={`al-cart-line ${selectedLine === l.product.id ? 'al-cart-selected' : ''}`}
            onClick={() => setSelectedLine(l.product.id)}
          >
            <div className="al-cart-nombre">
              {l.product.nombre}
              <small>{fmtARS(l.product.precio)} c/u</small>
            </div>
            <div className="al-qty">
              <button type="button" onClick={() => pos.setQty(l.product.id, l.cantidad - 1)} aria-label="Restar">−</button>
              <input
                value={l.cantidad}
                onChange={(e) => pos.setQty(l.product.id, Number(e.target.value) || 1)}
                onFocus={() => { setSelectedLine(l.product.id); setNumTarget('cantidad'); }}
                aria-label={`Cantidad de ${l.product.nombre}`}
              />
              <button type="button" onClick={() => pos.setQty(l.product.id, l.cantidad + 1)} aria-label="Sumar">+</button>
            </div>
            <span className="al-line-total">{fmtARS(l.product.precio * l.cantidad)}</span>
            <button type="button" className="al-btn al-btn-ghost" onClick={() => pos.removeLine(l.product.id)} aria-label={`Quitar ${l.product.nombre}`}><X size={14} /></button>
          </div>
        ))}
      </div>
    </>
  );

  const stockFiltered = React.useMemo(() => {
    const q = normTxt(stockSearch.trim());
    const base = q
      ? pos.products.filter((p) => normTxt(p.nombre).includes(q) || p.codigo.includes(q) || p.codigo_interno.includes(q))
      : pos.products;
    const { key, dir } = stockSort;
    return [...base].sort((a, b) => {
      if (key === 'nombre') return a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' }) * dir;
      if (key === 'precio') return (a.precio - b.precio) * dir;
      return (a.stock - b.stock) * dir;
    });
  }, [pos.products, stockSearch, stockSort]);

  React.useEffect(() => {
    if (tab === 'stock') setTimeout(() => stockScanRef.current?.focus(), 50);
  }, [tab]);

  React.useEffect(() => {
    if (pos.notice) {
      const t = setTimeout(() => pos.setNotice(null), 3500);
      return () => clearTimeout(t);
    }
  }, [pos.notice, pos]);

  const loadSales = React.useCallback(async () => {
    if (!businessId || !navigator.onLine) return;
    const { data, error } = await supabase
      .from('sales')
      .select('id, created_at, total, payment_method, customer_name, status, till, voided_at, void_reason, voided_by')
      .eq('business_id', businessId)
      .order('created_at', { ascending: false })
      .limit(40);
    if (!error) setSales((data ?? []) as unknown as SaleRow[]);
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const { data: td } = await supabase
      .from('sales')
      .select('total, payment_method')
      .eq('business_id', businessId)
      .eq('status', 'completed')
      .gte('created_at', start.toISOString());
    if (td) {
      const byMethod: Record<string, number> = {};
      let total = 0;
      for (const r of td as unknown as { total: number; payment_method: string }[]) {
        byMethod[r.payment_method] = (byMethod[r.payment_method] ?? 0) + Number(r.total);
        total += Number(r.total);
      }
      setTodayStats({ count: (td as unknown as unknown[]).length, total, byMethod });
    }
  }, [businessId]);

  const loadStockAdj = React.useCallback(async () => {
    if (!businessId || !navigator.onLine) return;
    const { data } = await supabase
      .from('stock_adjustments')
      .select('id, product_name, old_quantity, new_quantity, reason, user_name, created_at')
      .eq('business_id', businessId)
      .order('created_at', { ascending: false })
      .limit(60);
    setStockAdj((data ?? []) as unknown as StockAdjRow[]);
  }, [businessId]);

  React.useEffect(() => {
    if (tab === 'stock') void loadStockAdj();
  }, [tab, loadStockAdj]);

  const toggleSaleDetail = React.useCallback(async (id: string) => {
    if (openSaleId === id) { setOpenSaleId(null); return; }
    setOpenSaleId(id);
    if (!saleLines[id]) {
      setSaleLinesLoading(id);
      const { data } = await supabase.from('sale_items').select('product_name, cantidad, precio_unit, subtotal').eq('sale_id', id);
      setSaleLines((m) => ({ ...m, [id]: ((data ?? []) as unknown as { product_name: string; cantidad: number; precio_unit: number; subtotal: number }[]).map((i) => ({ nombre: i.product_name, cantidad: i.cantidad, precio: i.precio_unit, subtotal: i.subtotal })) }));
      setSaleLinesLoading(null);
    }
  }, [openSaleId, saleLines]);

  const loadShift = React.useCallback(async () => {
    if (!businessId || !navigator.onLine) return;
    const { data } = await supabase
      .from('cash_shifts')
      .select('id, opened_at, opening_float, till, user_id')
      .eq('business_id', businessId)
      .is('closed_at', null)
      .order('opened_at', { ascending: false });
    const map: Record<number, ShiftRow> = {};
    for (const r of (data ?? []) as unknown as ShiftRow[]) {
      const t = r.till ?? 1;
      if (!(t in map)) map[t] = r;
    }
    setOpenShifts(map);
    // nombre de quien abrió cada turno (para mostrarlo en la caja)
    const uid = Object.values(map).map((s) => s.user_id).find(Boolean);
    if (uid) {
      const { data: mem } = await supabase.rpc('get_business_members', { p_business_id: businessId } as any);
      const names: Record<string, string> = {};
      for (const m of (mem ?? []) as unknown as MemberRow[]) names[m.user_id] = m.full_name || m.email;
      setShiftNames(names);
    }
  }, [businessId]);

  React.useEffect(() => {
    setShift(openShifts[till] ?? null);
  }, [openShifts, till]);

  const loadClientes = React.useCallback(async () => {
    if (!businessId || !navigator.onLine) return;
    const [c, b] = await Promise.all([
      supabase.from('customers').select('id, name').eq('business_id', businessId).is('archived_at', null).order('name'),
      supabase.rpc('alm_customer_balances', { p_business_id: businessId } as any),
    ]);
    if (!c.error) setCustomers((c.data ?? []) as unknown as CustomerRow[]);
    if (!b.error) setBalances((b.data ?? []) as unknown as BalanceRow[]);
  }, [businessId]);

  React.useEffect(() => {
    if (tab === 'ventas') void loadSales();
  }, [tab, loadSales]);

  // (el Enter/Imprimir del ticket vive ahora en el teclado global, más abajo)

  React.useEffect(() => {
    void loadShift();
  }, [loadShift]);

  React.useEffect(() => {
    if (tab === 'clientes') void loadClientes();
  }, [tab, loadClientes]);

  const doOpenShift = React.useCallback(async () => {
    if (!businessId || !openForm) return;
    const { data, error } = await supabase.rpc('alm_open_shift', {
      p_business_id: businessId,
      p_opening_float: openForm.float.trim() === '' ? 0 : Number(openForm.float),
      p_till: till,
    } as any);
    if (error) {
      pos.setNotice({ kind: 'err', text: 'No se pudo abrir la caja: ' + error.message });
      return;
    }
    setOpenForm(null);
    const info = data as unknown as { auto_closed?: boolean; auto_opened_at?: string } | null;
    if (info?.auto_closed && info.auto_opened_at) {
      pos.setNotice({ kind: 'ok', text: `Caja abierta. El turno pendiente del ${fmtFecha(info.auto_opened_at)} se cerró solo (sin conteo físico).` });
    } else {
      pos.setNotice({ kind: 'ok', text: 'Caja abierta.' });
    }
    void loadShift();
  }, [businessId, openForm, pos, loadShift]);

  const doMovement = React.useCallback(async () => {
    if (!businessId || !movForm) return;
    const amount = Number(movForm.amount);
    if (Number.isNaN(amount) || amount <= 0) {
      pos.setNotice({ kind: 'err', text: 'Importe inválido.' });
      return;
    }
    const { error } = await supabase.rpc('alm_add_movement', {
      p_business_id: businessId,
      p_kind: movForm.kind,
      p_amount: amount,
      p_reason: movForm.reason,
      p_till: till,
    } as any);
    if (error) {
      pos.setNotice({ kind: 'err', text: 'No se pudo registrar el movimiento: ' + error.message });
      return;
    }
    setMovForm(null);
    pos.setNotice({ kind: 'ok', text: movForm.kind === 'in' ? 'Ingreso registrado.' : 'Egreso registrado.' });
  }, [businessId, movForm, pos]);

  const doCloseShift = React.useCallback(async () => {
    if (!businessId || !closeForm || !shift) return;
    const counted = Number(closeForm.counted);
    if (Number.isNaN(counted) || counted < 0) {
      pos.setNotice({ kind: 'err', text: 'Contado inválido.' });
      return;
    }
    const { data, error } = await supabase.rpc('alm_close_shift', {
      p_shift_id: shift.id,
      p_counted_cash: counted,
    } as any);
    if (error) {
      pos.setNotice({ kind: 'err', text: 'No se pudo cerrar la caja: ' + error.message });
      return;
    }
    setCloseForm(null);
    setCloseReport(data as unknown as CloseReport);
    setShift(null);
  }, [businessId, closeForm, shift, pos]);

  const doPayment = React.useCallback(async () => {
    if (!businessId || !payForm) return;
    const amount = Number(payForm.amount);
    if (Number.isNaN(amount) || amount <= 0) {
      pos.setNotice({ kind: 'err', text: 'Importe inválido.' });
      return;
    }
    const { error } = await supabase.rpc('alm_customer_payment', {
      p_business_id: businessId,
      p_customer_id: payForm.customer.customer_id,
      p_amount: amount,
      p_note: '',
    } as any);
    if (error) {
      pos.setNotice({ kind: 'err', text: 'No se pudo registrar el pago: ' + error.message });
      return;
    }
    setPayForm(null);
    pos.setNotice({ kind: 'ok', text: 'Pago registrado.' });
    void loadClientes();
  }, [businessId, payForm, pos, loadClientes]);

  const focusScan = React.useCallback(() => {
    setTimeout(() => scanRef.current?.focus(), 50);
  }, []);

  const handleMiss = React.useCallback((codigo: string, catalog?: { nombre?: string; marca?: string }) => {
    setAddForm({ codigo, nombre: catalog?.nombre ?? '', marca: catalog?.marca ?? '', precio: '', stock: '' });
  }, []);

  const onScanEnter = React.useCallback(() => {
    const code = scan.trim();
    if (!code) return;
    setScan('');
    void pos.addByCode(code, handleMiss);
    focusScan();
  }, [scan, pos, handleMiss, focusScan]);

  const openReceiptFromSale = React.useCallback(async (saleId: string) => {
    const { data: sale } = await supabase.from('sales').select('*').eq('id', saleId).maybeSingle();
    const { data: items } = await supabase.from('sale_items').select('*').eq('sale_id', saleId);
    if (!sale) return;
    const s = sale as unknown as SaleRow & { subtotal: number; descuento: number; pagado: number; vuelto: number };
    setReceipt({
      fecha: s.created_at,
      negocio: almBiz?.name ?? '',
      cliente: s.customer_name,
      method: s.payment_method,
      lines: ((items ?? []) as unknown as { product_name: string; cantidad: number; precio_unit: number; subtotal: number }[]).map((i) => ({
        nombre: i.product_name,
        cantidad: Number(i.cantidad),
        precio_unit: Number(i.precio_unit),
        subtotal: Number(i.subtotal),
      })),
      subtotal: Number(s.subtotal),
      descuento: Number(s.descuento),
      total: Number(s.total),
      pagado: Number(s.pagado),
      offline: false,
      till: s.till ?? 1,
    });
  }, [almBiz]);

  const onCobrar = React.useCallback(async () => {
    if (!pos.cart.length) return;
    if (!shift) {
      pos.setNotice({ kind: 'err', text: `No hay caja abierta (caja ${till}). Aprieta "Abrir caja" para poder cobrar.` });
      return;
    }
    const pag = pagado.trim() === '' ? total : Number(pagado);
    if (Number.isNaN(pag)) {
      pos.setNotice({ kind: 'err', text: 'Importe pagado inválido.' });
      return;
    }
    if (method === 'efectivo' && pag < total) {
      pos.setNotice({ kind: 'err', text: 'El efectivo recibido es menor al total.' });
      return;
    }
    if (method === 'fiado' && !cliente.trim()) {
      pos.setNotice({ kind: 'err', text: 'En fiado indicá el nombre del cliente.' });
      return;
    }
    const info: ReceiptInfo | null = await pos.checkout({ method, pagado: pag, descuento: desc, customer_name: cliente, notes: '', till });
    if (!info) return;
    playCheckout();
    setPagado('');
    setDescuento('');
    setCliente('');
    if (info.offline) {
      setReceipt({
        fecha: new Date().toISOString(),
        negocio: almBiz?.name ?? '',
        cliente,
        method,
        lines: pos.cart.map((l) => ({ nombre: l.product.nombre, cantidad: l.cantidad, precio_unit: l.product.precio, subtotal: l.product.precio * l.cantidad })),
        subtotal,
        descuento: desc,
        total: info.total,
        pagado: pag,
        offline: true,
        till,
      });
    } else {
      await openReceiptFromSale(info.saleId);
    }
  }, [pos, pagado, total, method, cliente, desc, almBiz, openReceiptFromSale, subtotal, shift, till]);

  const submitAdd = React.useCallback(async () => {
    if (!addForm || !businessId) return;
    const codigo = addForm.codigo.trim();
    const nombre = addForm.nombre.trim();
    if (!codigo || !nombre) {
      pos.setNotice({ kind: 'err', text: 'Código y nombre son obligatorios.' });
      return;
    }
    const { error } = await supabase.rpc('alm_upsert_product', {
      p_business_id: businessId,
      p_codigo: codigo,
      p_nombre: nombre,
      p_marca: addForm.marca,
      p_precio: addForm.precio.trim() === '' ? null : Number(addForm.precio),
      p_stock: addForm.stock.trim() === '' ? null : Number(addForm.stock),
    } as any);
    if (error) {
      pos.setNotice({ kind: 'err', text: 'No se pudo agregar: ' + error.message });
      return;
    }
    setAddForm(null);
    pos.setNotice({ kind: 'ok', text: 'Producto agregado.' });
    void pos.refresh();
    focusScan();
  }, [addForm, businessId, pos, focusScan]);

  // ±1/±5 sin teclado sobre el valor absoluto de "Nuevo stock" (nunca baja de 0)
  const bumpStock = React.useCallback((d: number) => {
    setAdjustForm((f) => (f ? { ...f, cantidad: String(Math.max(0, (parseInt(f.cantidad, 10) || 0) + d)) } : f));
  }, []);

  const submitAdjust = React.useCallback(async () => {
    if (!adjustForm || !businessId) return;
    const motivo = adjustForm.motivo.trim();
    if (!motivo) {
      pos.setNotice({ kind: 'err', text: 'El motivo del ajuste es obligatorio.' });
      return;
    }
    const { error } = await supabase.rpc('alm_adjust_stock', {
      p_business_id: businessId,
      p_product_id: adjustForm.product.id,
      p_new_quantity: Number(adjustForm.cantidad),
      p_reason: motivo,
    } as any);
    if (error) {
      pos.setNotice({ kind: 'err', text: 'No se pudo ajustar: ' + error.message });
      return;
    }
    setAdjustForm(null);
    pos.setNotice({ kind: 'ok', text: 'Stock ajustado.' });
    void pos.refresh();
  }, [adjustForm, businessId, pos]);

  const loadReport = React.useCallback(async () => {
    if (!businessId || !navigator.onLine) return;
    const start = new Date(reportDay + 'T00:00:00');
    const end = new Date(reportDay + 'T23:59:59.999');
    const [s, sh, sv] = await Promise.all([
      supabase
        .from('sales')
        .select('id, created_at, till, total, payment_method, customer_name')
        .eq('business_id', businessId)
        .eq('status', 'completed')
        .gte('created_at', start.toISOString())
        .lte('created_at', end.toISOString()),
      supabase
        .from('cash_shifts')
        .select('id, till, opened_at, closed_at, opening_float, expected_cash, counted_cash, difference, total_sales, sales_count')
        .eq('business_id', businessId)
        .or(`opened_at.gte.${start.toISOString()},opened_at.lte.${end.toISOString()}`),
      supabase
        .from('sales')
        .select('total')
        .eq('business_id', businessId)
        .eq('status', 'voided')
        .gte('created_at', start.toISOString())
        .lte('created_at', end.toISOString()),
    ]);
    setReportSales((s.data ?? []) as unknown as ReportSaleRow[]);
    setReportVoided({ count: (sv.data ?? []).length, total: (sv.data ?? []).reduce((a, r) => a + Number((r as unknown as { total: number }).total), 0) });
    const shifts = (sh.data ?? []) as unknown as ReportShiftRow[];
    setReportShifts(shifts);
    if (shifts.length) {
      const { data: mv } = await supabase
        .from('cash_movements')
        .select('shift_id, kind, amount')
        .in('shift_id', shifts.map((x) => x.id));
      setReportMoves((mv ?? []) as unknown as ReportMoveRow[]);
    } else {
      setReportMoves([]);
    }
  }, [businessId, reportDay]);

  const loadMembers = React.useCallback(async () => {
    if (!businessId || !navigator.onLine) return;
    const { data, error } = await supabase.rpc('get_business_members', { p_business_id: businessId } as any);
    if (!error) setMembers((data ?? []) as unknown as MemberRow[]);
  }, [businessId]);

  const loadPerms = React.useCallback(async () => {
    if (!businessId || !navigator.onLine) return;
    const { data } = await supabase.rpc('alm_member_perms', { p_business_id: businessId } as any);
    const rows = (data ?? []) as unknown as { user_id: string; perms: string[] | null }[];
    const map: Record<string, string[] | null> = {};
    for (const r of rows) map[r.user_id] = r.perms;
    setPermsMap(map);
  }, [businessId]);

  React.useEffect(() => {
    void loadPerms();
  }, [loadPerms]);

  // Acceso por sección: null = todo; si hay lista, solo lo listado (caja siempre)
  const can = React.useCallback((s: string) => {
    if (s === 'caja' || s === 'tareas') return true;
    const p = permsMap[user?.id ?? ''];
    return !p ? true : p.includes(s);
  }, [permsMap, user]);

  React.useEffect(() => {
    if (!can(tab)) setTab('caja');
  }, [tab, can]);

  const togglePerm = React.useCallback(async (userId: string, section: string) => {
    if (!businessId) return;
    const cur = permsMap[userId] ?? [...SECTIONS];
    const next = cur.includes(section) ? cur.filter((s) => s !== section) : [...cur, section];
    setPermsMap((m) => ({ ...m, [userId]: next }));
    const { error } = await supabase.rpc('alm_set_member_perms', {
      p_business_id: businessId,
      p_member_user_id: userId,
      p_perms: next,
    } as any);
    if (error) pos.setNotice({ kind: 'err', text: 'No se pudo guardar el acceso: ' + error.message });
  }, [businessId, permsMap, pos]);

  // ── Carritos en pausa (persisten en localStorage) ──
  React.useEffect(() => {
    try { window.localStorage.setItem('al-parked', JSON.stringify(parked)); } catch { /* ignore */ }
  }, [parked]);

  // los errores se ven como pop-up rojo y se solos a los 4s
  React.useEffect(() => {
    if (pos.notice?.kind !== 'err') return;
    const t = window.setTimeout(() => pos.setNotice(null), 4000);
    return () => window.clearTimeout(t);
  }, [pos.notice, pos.setNotice]);

  React.useEffect(() => {
    try { window.localStorage.setItem('al-keypad', keypadOpen ? '1' : '0'); } catch { /* ignore */ }
  }, [keypadOpen]);
  React.useEffect(() => {
    try { window.localStorage.setItem('al-split', splitView ? '1' : '0'); } catch { /* ignore */ }
  }, [splitView]);

  // desglose por día del turno que se está cerrando (si abarca más de un día)
  React.useEffect(() => {
    if (!closeForm || !shift || !businessId) return;
    let on = true;
    void (async () => {
      const { data } = await supabase
        .from('sales')
        .select('created_at, total')
        .eq('business_id', businessId)
        .eq('status', 'completed')
        .gte('created_at', shift.opened_at);
      if (!on) return;
      const map = new Map<string, { count: number; total: number }>();
      for (const r of (data ?? []) as unknown as { created_at: string; total: number }[]) {
        const key = new Date(r.created_at).toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit' });
        const e = map.get(key) ?? { count: 0, total: 0 };
        e.count += 1;
        e.total += Number(r.total);
        map.set(key, e);
      }
      setCloseDays([...map.entries()].map(([day, v]) => ({ day, ...v })).sort((a, b) => (a.day < b.day ? 1 : -1)));
    })();
    return () => { on = false; };
  }, [closeForm, shift, businessId]);

  // eliminar productos: papelera por fila o varias a la vez, sin confirmación
  const doDelete = React.useCallback(async (ids: string[]) => {
    if (!ids.length || !businessId) return;
    const { data, error } = await supabase.rpc('alm_delete_products', { p_business_id: businessId, p_ids: ids } as any);
    if (error) {
      pos.setNotice({ kind: 'err', text: 'No se pudo eliminar: ' + error.message });
      return;
    }
    pos.setNotice({ kind: 'ok', text: Number(data) === 1 ? 'Producto eliminado.' : `${Number(data)} productos eliminados.` });
    setSelProds((s) => s.filter((x) => !ids.includes(x)));
    void pos.refresh();
  }, [businessId, pos]);

  const parkCart = React.useCallback(() => {
    if (!pos.cart.length) return;
    const c: ParkedCart = {
      id: String(Date.now()),
      till,
      savedAt: new Date().toISOString(),
      items: pos.cart.map((l) => ({ product_id: l.product.id, codigo: l.product.codigo, nombre: l.product.nombre, precio: l.product.precio, cantidad: l.cantidad })),
    };
    setParked((p) => [c, ...p].slice(0, 10));
    pos.clearCart();
    playClick();
    pos.setNotice({ kind: 'ok', text: 'Carrito puesto en pausa.' });
  }, [pos, till]);

  const resumeCart = React.useCallback((c: ParkedCart) => {
    const lines = c.items
      .map((it) => {
        const p = pos.products.find((x) => x.id === it.product_id);
        return p ? { product: p, cantidad: it.cantidad } : null;
      })
      .filter((x): x is NonNullable<typeof x> => !!x);
    if (!lines.length) {
      pos.setNotice({ kind: 'err', text: 'Ningún producto de ese carrito sigue existiendo.' });
      return;
    }
    pos.setCartLines(lines as never);
    setParked((p) => p.filter((x) => x.id !== c.id));
    pos.setNotice({ kind: 'ok', text: 'Carrito retomado.' });
  }, [pos]);

  // ── Anular venta (OWNER/ADMIN) con repuesto de stock ──
  const doVoid = React.useCallback(async () => {
    if (!voidForm) return;
    const { error } = await supabase.rpc('alm_void_sale', { p_sale_id: voidForm.saleId, p_reason: voidForm.reason } as any);
    if (error) {
      pos.setNotice({ kind: 'err', text: 'No se pudo anular: ' + error.message });
      return;
    }
    setVoidForm(null);
    pos.setNotice({ kind: 'ok', text: 'Venta anulada y stock repuesto.' });
    void loadSales();
    void pos.refresh();
  }, [voidForm, pos, loadSales]);

  // ── Teclado numérico en pantalla (mobile) ──
  const padPress = React.useCallback((d: string) => {
    if (numTarget === 'pagado') {
      if (d === 'back') setPagado((v) => v.slice(0, -1));
      else setPagado((v) => (v + d).slice(0, 9));
    } else if (numTarget === 'descuento') {
      if (d === 'back') setDescuento((v) => v.slice(0, -1));
      else setDescuento((v) => (v + d).slice(0, 9));
    } else {
      if (!selectedLine) {
        pos.setNotice({ kind: 'err', text: 'Tocá una línea del carrito para cambiar su cantidad.' });
        return;
      }
      if (d === 'back') {
        if (qtyBuf) setQtyBuf((b) => b.slice(0, -1));
        else {
          const cur = pos.cart.find((l) => l.product.id === selectedLine)?.cantidad ?? 1;
          pos.setQty(selectedLine, Math.max(0, cur - 1));
        }
        return;
      }
      const next = (qtyBuf + d).slice(0, 4);
      setQtyBuf(next);
      const n = Number(next);
      if (Number.isFinite(n) && n > 0) pos.setQty(selectedLine, n);
    }
  }, [numTarget, selectedLine, qtyBuf, pos]);

  React.useEffect(() => { setQtyBuf(''); }, [numTarget, selectedLine]);

  // ── Teclado global + gesto de atrás (swipe) ─────────────────────────────
  // Enter = confirmar lo que haya abierto (guardar/cobrar/imprimir) esté o no
  // el foco en un campo; Esc = cerrar popups y vaciar el carrito; la pistola
  // escribe el código aunque el foco esté en otra parte; el swipe de atrás
  // de Android cierra el popup abierto (history push/pop).
  // en mobile el sidebar es un overlay: el swipe de atrás lo cierra sin cambiar de pestaña
  const mobileDrawer = sidebarOpen && window.innerWidth < 900;
  const anyModalNoDrawer = !!(receipt || scannerOpen || openForm || addForm || adjustForm || movForm || closeForm || closeReport || payForm || importOpen || exportOpen || voidForm || parkOpen);
  const anyModal = anyModalNoDrawer || mobileDrawer;
  const scanBuf = React.useRef('');
  const pushedRef = React.useRef(false);
  const selfPopRef = React.useRef(false);

  const closeAllModals = React.useCallback(() => {
    setReceipt(null); setScannerOpen(false); setOpenForm(null); setAddForm(null);
    setAdjustForm(null); setMovForm(null); setCloseForm(null); setCloseReport(null);
    setPayForm(null); setImportOpen(false); setExportOpen(false); setSidebarOpen(false); setVoidForm(null); setParkOpen(false);
  }, []);

  React.useEffect(() => {
    if (anyModal && !pushedRef.current) {
      pushedRef.current = true;
      window.history.pushState({ almModal: true }, '');
    } else if (!anyModal && pushedRef.current) {
      // cierre desde la UI (no por gesto): el back() posterior debe ignorarse
      pushedRef.current = false;
      selfPopRef.current = true;
      window.history.back();
    }
  }, [anyModal]);

  React.useEffect(() => {
    const onPop = () => {
      if (selfPopRef.current) { selfPopRef.current = false; return; } // nuestro propio back() de limpieza
      pushedRef.current = false;
      closeAllModals(); // gesto real de atrás: cierra lo abierto
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [closeAllModals]);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const editable = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT');
      const inScanField = t === scanRef.current || t === stockScanRef.current;

      if (e.key === 'Escape') {
        if (receipt) setReceipt(null);
        else if (scannerOpen) setScannerOpen(false);
        else if (openForm) setOpenForm(null);
        else if (addForm) setAddForm(null);
        else if (adjustForm) setAdjustForm(null);
        else if (movForm) setMovForm(null);
        else if (closeForm) setCloseForm(null);
        else if (closeReport) setCloseReport(null);
        else if (payForm) setPayForm(null);
        else if (importOpen) setImportOpen(false);
        else if (exportOpen) setExportOpen(false);
        else if (voidForm) setVoidForm(null);
        else if (parkOpen) setParkOpen(false);
        else if (mobileDrawer) setSidebarOpen(false);
        else if (tab === 'caja' && pos.cart.length) pos.clearCart();
        return;
      }

      if (e.key !== 'Enter') {
        // pistola sin foco en campo: los dígitos van a un buffer interno
        if (!editable && e.key.length === 1 && /\d/.test(e.key)) scanBuf.current += e.key;
        else scanBuf.current = '';
        return;
      }

      const code = scanBuf.current;
      scanBuf.current = '';
      if (code.length >= 4) {
        e.preventDefault(); // el Enter de la pistola no debe re-activar el botón con foco
        if (tab === 'stock') {
          const p = pos.products.find((x) => x.codigo === code || x.codigo_interno === code);
          if (p) setAdjustForm({ product: p, cantidad: String(p.stock), motivo: '' });
          else setAddForm({ codigo: code, nombre: '', marca: '', precio: '', stock: '' });
        } else if (tab === 'caja') {
          void pos.addByCode(code, handleMiss);
        }
        return;
      }
      if (receipt) { window.print(); return; }
      if (scannerOpen) return;
      if (openForm) { void doOpenShift(); return; }
      if (addForm) { void submitAdd(); return; }
      if (adjustForm) { void submitAdjust(); return; }
      if (movForm) { void doMovement(); return; }
      if (closeForm) { void doCloseShift(); return; }
      if (payForm) { void doPayment(); return; }
      if (importOpen) return;
      if (exportOpen) return;
      if (parkOpen) return;
      if (voidForm) { void doVoid(); return; }
      if (closeReport) { setCloseReport(null); return; }
      if (inScanField && scan.trim()) return; // el campo de scan ya maneja su propio Enter
      if (tab === 'caja' && pos.cart.length) void onCobrar();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [receipt, scannerOpen, openForm, addForm, adjustForm, movForm, closeForm, closeReport, payForm, importOpen, exportOpen, voidForm, mobileDrawer, tab, pos, scan, handleMiss, submitAdd, submitAdjust, doOpenShift, doMovement, doCloseShift, doPayment, onCobrar, doVoid]);

  const doAddMember = React.useCallback(async () => {
    if (!businessId || !memberForm) return;
    const { error } = await supabase.rpc('add_business_member_by_email', {
      p_business_id: businessId,
      p_email: memberForm.email,
      p_role: memberForm.role,
    } as any);
    if (error) {
      const msg = error.message ?? '';
      pos.setNotice({
        kind: 'err',
        text: msg.includes('NO_ACCOUNT')
          ? 'Ese email no tiene cuenta Neudi. Que se registre primero (Crear cuenta) y recién después volvé a agregarlo acá como empleado.'
          : 'No se pudo agregar: ' + msg,
      });
      return;
    }
    setMemberForm(null);
    pos.setNotice({ kind: 'ok', text: 'Empleado agregado.' });
    void loadMembers();
  }, [businessId, memberForm, pos, loadMembers]);

  const doRemoveMember = React.useCallback(async (userId: string) => {
    if (!businessId) return;
    const { error } = await supabase.rpc('remove_business_member', {
      p_business_id: businessId,
      p_member_user_id: userId,
    } as any);
    if (error) {
      pos.setNotice({ kind: 'err', text: 'No se pudo quitar: ' + error.message });
      return;
    }
    pos.setNotice({ kind: 'ok', text: 'Miembro quitado.' });
    void loadMembers();
  }, [businessId, pos, loadMembers]);

  React.useEffect(() => {
    if (tab === 'reportes') void loadReport();
  }, [tab, loadReport]);

  const normKey = (s: string) => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');

  // CSV/TSV con comillas correctas (compatible con export de Google Sheets)
  const parseCsvLike = (text: string, delim: string): Record<string, string>[] => {
    const splitLine = (line: string) => {
      const out: string[] = [];
      let cur = '';
      let q = false;
      for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (q) {
          if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
          else if (c === '"') q = false;
          else cur += c;
        } else if (c === '"') q = true;
        else if (c === delim) { out.push(cur); cur = ''; }
        else cur += c;
      }
      out.push(cur);
      return out;
    };
    const lines = text.split(/\r?\n/).filter((l) => l.trim().length);
    if (!lines.length) return [];
    const head = splitLine(lines[0]).map((h) => h.trim());
    return lines.slice(1).map((l) => {
      const cells = splitLine(l);
      const row: Record<string, string> = {};
      head.forEach((h, i) => { row[h] = (cells[i] ?? '').trim(); });
      return row;
    });
  };

  // Tablas markdown (| a | b |), ignorando la fila de separación
  const parseMdTable = (text: string): Record<string, string>[] => {
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.startsWith('|') && l.endsWith('|'));
    if (lines.length < 2) return [];
    const cells = (l: string) => l.slice(1, -1).split('|').map((c) => c.trim());
    const head = cells(lines[0]);
    return lines.slice(1)
      .filter((l) => !/^\|[\s:-]+(\|[\s:-]+)*\|$/.test(l))
      .map((l) => {
        const c = cells(l);
        const row: Record<string, string> = {};
        head.forEach((h, i) => { row[h] = c[i] ?? ''; });
        return row;
      });
  };

  const onImportFile = React.useCallback(async (file: File) => {
    try {
      const name = file.name.toLowerCase();
      let raw: Record<string, string>[] = [];
      if (name.endsWith('.md')) {
        raw = parseMdTable(await file.text());
      } else if (name.endsWith('.csv') || name.endsWith('.tsv') || name.endsWith('.txt')) {
        const text = await file.text();
        raw = parseCsvLike(text, name.endsWith('.tsv') || text.includes('\t') ? '\t' : ',');
      } else {
        const buf = await file.arrayBuffer();
        const wb = XLSX.read(buf, { type: 'array' });
        const ws = wb.Sheets[wb.SheetNames[0]];
        raw = XLSX.utils.sheet_to_json<Record<string, string>>(ws, { defval: '' });
      }
      const pick = (row: Record<string, string>, keys: string[]): string => {
        for (const k of Object.keys(row)) {
          if (keys.includes(normKey(k))) return String(row[k] ?? '').trim();
        }
        return '';
      };
      const rows = raw
        .map((r) => ({
          codigo: pick(r, ['codigo', 'code', 'barcode', 'codigodebarras', 'ean']),
          nombre: pick(r, ['nombre', 'name', 'producto', 'product', 'descripcion', 'description']),
          marca: pick(r, ['marca', 'brand']),
          presentacion: pick(r, ['presentacion', 'presentation', 'tamano', 'size']),
          precio: pick(r, ['precio', 'price', 'pv', 'preciodeventa']),
          costo: pick(r, ['costo', 'cost', 'preciocosto']),
          stock: pick(r, ['stock', 'cantidad', 'qty']),
          stock_minimo: pick(r, ['stockminimo', 'minimo', 'stockmin', 'reorden']),
        }))
        .filter((r) => r.codigo && r.nombre);
      if (!rows.length) {
        pos.setNotice({ kind: 'err', text: 'El archivo no tiene filas con código y nombre.' });
        return;
      }
      setImportRows(rows);
      pos.setNotice({ kind: 'ok', text: `${rows.length} fila(s) listas para importar.` });
    } catch {
      pos.setNotice({ kind: 'err', text: 'No se pudo leer el archivo (¿es .xlsx/.xls/.csv/.tsv/.md?).' });
    }
  }, [pos]);

  const doImport = React.useCallback(async () => {
    if (!businessId || !importRows.length) return;
    const rows = importZeroStock ? importRows.map((r) => ({ ...r, stock: '0' })) : importRows;
    const { data, error } = await supabase.rpc('alm_import_products', { p_business_id: businessId, p_rows: rows, p_zero_stock: importZeroStock } as any);
    if (error) {
      pos.setNotice({ kind: 'err', text: 'Import falló: ' + error.message });
      return;
    }
    const d = data as unknown as { inserted: number; updated: number; skipped: number };
    setImportOpen(false);
    setImportRows([]);
    pos.setNotice({ kind: 'ok', text: `Import: ${d.inserted} nuevos, ${d.updated} actualizados${d.skipped ? `, ${d.skipped} omitidos` : ''}.` });
    void pos.refresh();
  }, [businessId, importRows, pos]);

  // ── Exportar: productos y reporte del día en XLSX / CSV (Sheets) / MD / PDF
  const saveBlob = React.useCallback((filename: string, content: string, mime: string) => {
    const url = URL.createObjectURL(new Blob([content], { type: mime }));
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 500);
  }, []);

  const buildSections = React.useCallback((): { name: string; rows: string[][] }[] => {
    if (exportScope === 'productos') {
      return [{
        name: 'Productos',
        rows: [
          ['codigo', 'nombre', 'marca', 'presentacion', 'precio', 'costo', 'stock', 'stock_minimo'],
          ...pos.products.map((p) => [p.codigo, p.nombre, p.marca, p.presentacion, String(p.precio), String(p.costo), String(p.stock), String(p.stock_minimo)]),
        ],
      }];
    }
    const shiftTill = (id: string) => reportShifts.find((s) => s.id === id)?.till ?? 0;
    const tills = Array.from(new Set([...reportSales.map((s) => s.till), ...reportShifts.map((s) => s.till)])).sort((a, b) => a - b);
    const resumen: string[][] = [['caja', 'ventas', 'efectivo', 'transferencia', 'tarjeta', 'fiado', 'total']];
    for (const t of tills) {
      const sals = reportSales.filter((r) => r.till === t);
      const byM: Record<string, number> = {};
      for (const r of sals) byM[r.payment_method] = (byM[r.payment_method] ?? 0) + Number(r.total);
      resumen.push([String(t), String(sals.length), String(byM.efectivo ?? 0), String(byM.transferencia ?? 0), String(byM.tarjeta ?? 0), String(byM.fiado ?? 0), String(sals.reduce((s, r) => s + Number(r.total), 0))]);
    }
    const turnos: string[][] = [['caja', 'apertura', 'cierre', 'inicial', 'esperado', 'contado', 'diferencia', 'nota']];
    for (const sh of reportShifts) turnos.push([String(sh.till), sh.opened_at, sh.closed_at ?? '', String(sh.opening_float), String(sh.expected_cash), String(sh.counted_cash ?? ''), String(sh.difference ?? ''), sh.counted_cash == null && sh.closed_at ? 'cierre automático, sin conteo físico' : '']);
    const movs: string[][] = [['caja', 'tipo', 'importe']];
    for (const m of reportMoves) movs.push([String(shiftTill(m.shift_id)), m.kind, String(m.amount)]);
    const ventas: string[][] = [['fecha', 'caja', 'metodo', 'cliente', 'total']];
    for (const s of reportSales) ventas.push([s.created_at, String(s.till), s.payment_method, s.customer_name ?? '', String(s.total)]);
    return [
      { name: 'Resumen por caja', rows: resumen },
      { name: 'Turnos', rows: turnos },
      { name: 'Movimientos', rows: movs },
      { name: 'Ventas', rows: ventas },
    ];
  }, [exportScope, pos.products, reportSales, reportShifts, reportMoves]);

  const doExport = React.useCallback((fmt: 'xlsx' | 'csv' | 'md' | 'pdf') => {
    const sections = buildSections();
    const base = exportScope === 'productos' ? 'productos' : `reporte-${reportDay}`;
    if (fmt === 'xlsx') {
      const wb = XLSX.utils.book_new();
      for (const s of sections) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(s.rows), s.name.slice(0, 30));
      XLSX.writeFile(wb, `${base}.xlsx`);
      return;
    }
    if (fmt === 'csv') {
      const lines: string[] = [];
      for (const s of sections) {
        lines.push(`# ${s.name}`);
        for (const r of s.rows) lines.push(r.map((c) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(','));
        lines.push('');
      }
      saveBlob(`${base}.csv`, lines.join('\n'), 'text/csv');
      return;
    }
    if (fmt === 'md') {
      const parts = [`# ${exportScope === 'productos' ? 'Productos' : `Reporte del día ${reportDay}`}`];
      for (const s of sections) {
        parts.push(`## ${s.name}`);
        const [head, ...body] = s.rows;
        parts.push('| ' + head.join(' | ') + ' |');
        parts.push('|' + head.map(() => '---').join('|') + '|');
        for (const r of body) parts.push('| ' + r.join(' | ') + ' |');
      }
      saveBlob(`${base}.md`, parts.join('\n'), 'text/markdown');
      return;
    }
    const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
    const w = window.open('', '_blank');
    if (!w) {
      pos.setNotice({ kind: 'err', text: 'El navegador bloqueó la ventana de impresión.' });
      return;
    }
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(base)}</title><style>body{font-family:sans-serif;margin:24px}h1{font-size:20px}h2{font-size:15px;margin:18px 0 6px}table{border-collapse:collapse}td,th{border:1px solid #999;padding:4px 8px;font-size:12px;text-align:left}</style></head><body><h1>${esc(base)}</h1>${sections.map((s) => `<h2>${esc(s.name)}</h2><table>${s.rows.map((r, i) => `<tr>${r.map((c) => (i === 0 ? `<th>${esc(c)}</th>` : `<td>${esc(c)}</td>`)).join('')}</tr>`).join('')}</table>`).join('')}</body></html>`);
    w.document.close();
    w.focus();
    w.print();
  }, [buildSections, exportScope, reportDay, pos, saveBlob]);

  React.useEffect(() => {
    if (tab === 'equipo') void loadMembers();
  }, [tab, loadMembers]);

  const shiftStale = shift ? Date.now() - new Date(shift.opened_at).getTime() > 12 * 3600 * 1000 : false;

  return (
    <div className="al-root" data-theme={theme}>
      <header className="al-head al-no-print">
        <button type="button" className="al-btn al-btn-ghost al-icon-btn" onClick={toggleSidebar} aria-label="Alternar menú"><Menu size={18} /></button>
        <div className="al-brand">
          <span className="al-brand-biz">{almBiz?.name ?? '—'}</span>
          <span className="al-brand-neudi">Neudi</span>
        </div>
        <div className="al-head-spacer" />
        <button type="button" className="al-btn al-btn-ghost al-icon-btn" onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))} aria-label="Cambiar tema">
          {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
        </button>
        <button
          type="button"
          className={`al-btn al-btn-ghost al-icon-btn ${soundOn ? '' : 'al-ico-muted'}`}
          onClick={() => { const n = !soundOn; setSoundOn(n); setUiSoundEnabled(n); if (n) playClick(); }}
          aria-label={soundOn ? 'Silenciar sonidos' : 'Activar sonidos'}
          title={soundOn ? 'Sonidos activados (click para silenciar)' : 'Sonidos silenciados (click para activar)'}
        >
          {soundOn ? <Volume2 size={18} /> : <VolumeX size={18} />}
        </button>
        {pos.pending > 0 && (
          <button type="button" className="al-badge al-badge-pending" onClick={() => { void pos.syncOutbox(); void pos.refresh(); }}>
            {pos.pending} sin sincronizar
          </button>
        )}
        <button type="button" className="al-btn al-btn-ghost" onClick={() => void pos.refresh()}><RefreshCw size={14} /> Stock</button>
        <div className="al-biz-switch">
          <button type="button" className="al-btn al-biz-btn" onClick={() => setBizDropOpen((v) => !v)} aria-label="Cambiar negocio" aria-expanded={bizDropOpen}>
            {almBiz?.name ?? 'Negocio'} <ChevronDown size={14} />
          </button>
          {bizDropOpen && (
            <>
              <div className="al-biz-backdrop" onClick={() => setBizDropOpen(false)} />
              <div className="al-menu al-no-print" role="menu">
                <div className="al-menu-head">Mis negocios ({businesses.length})</div>
                {businesses.map((b) => (
                  <button
                    key={b.businessId}
                    type="button"
                    role="menuitem"
                    className={`al-menu-item ${b.businessId === businessId ? 'al-menu-item-active' : ''}`}
                    onClick={() => { setBizDropOpen(false); syncSwitch(b); }}
                  >
                    <span className="al-menu-name">{b.name}</span>
                    <span className="al-menu-type">{b.productCode === 'almacenes' ? 'Almacén' : 'Agenda'}</span>
                  </button>
                ))}
                <a className="al-menu-item al-menu-create" href="/onboarding">+ Crear negocio</a>
              </div>
            </>
          )}
        </div>
      </header>

      <div className="al-body">
        {sidebarOpen && (
          <>
            <div className="al-drawer-backdrop al-sidebar-backdrop" onClick={() => setSidebarOpen(false)} />
            <aside className="al-sidebar" aria-label="Menú principal">
              <div className="al-drawer-head">
                <strong>Neudi almacén</strong>
                <button type="button" onClick={() => setSidebarOpen(false)} aria-label="Cerrar menú"><X size={16} /></button>
              </div>
              {/* Selector de negocios (mobile: vive acá, no en el header) */}
              {businesses.length > 0 && (
                <div className="al-drawer-biz">
                  <div className="al-menu-head">Mis negocios ({businesses.length})</div>
                  <nav className="al-drawer-nav">
                    {businesses.map((b) => (
                      <button
                        key={b.businessId}
                        type="button"
                        className={`al-drawer-item ${b.businessId === businessId ? 'al-drawer-active' : ''}`}
                        onClick={() => { syncSwitch(b); setSidebarOpen(false); }}
                      >
                        <span>{b.name}</span>
                        <span className="al-menu-type">{b.productCode === 'almacenes' ? 'Almacén' : 'Agenda'}</span>
                      </button>
                    ))}
                    <a className="al-drawer-item al-menu-create" href="/onboarding">+ Crear negocio</a>
                  </nav>
                  <div className="al-drawer-sep" />
                </div>
              )}
              <nav className="al-drawer-nav">
                {(([['caja', 'Caja'], ['stock', 'Stock'], ['ventas', 'Ventas'], ['clientes', 'Clientes']] as [Tab, string][]).filter(([t]) => can(t))).map(([t, label]) => (
                  <button
                    key={t}
                    type="button"
                    className={`al-drawer-item ${tab === t ? 'al-drawer-active' : ''}`}
                    onClick={() => { setTab(t); if (window.innerWidth < 900) setSidebarOpen(false); }}
                  >
                    {label}
                  </button>
                ))}
              </nav>
              <div className="al-drawer-sep" />
              <nav className="al-drawer-nav">
                <button
                  type="button"
                  className={`al-drawer-item ${tab === 'tareas' ? 'al-drawer-active' : ''}`}
                  onClick={() => { setTab('tareas'); if (window.innerWidth < 900) setSidebarOpen(false); }}
                >
                  Tareas
                </button>
              </nav>
              <div className="al-drawer-sep" />
              <nav className="al-drawer-nav">
                {(([['equipo', 'Equipo'], ['reportes', 'Reportes']] as [Tab, string][]).filter(([t]) => can(t))).map(([t, label]) => (
                  <button
                    key={t}
                    type="button"
                    className={`al-drawer-item ${tab === t ? 'al-drawer-active' : ''}`}
                    onClick={() => { setTab(t); if (window.innerWidth < 900) setSidebarOpen(false); }}
                  >
                    {label}
                  </button>
                ))}
              </nav>
              <div className="al-drawer-bottom">
                <button type="button" className="al-drawer-item" onClick={() => pos.setNotice({ kind: 'ok', text: 'Configuración: próximamente.' })}>Configuración</button>
                <div className="al-drawer-sep" />
                <button type="button" className="al-drawer-item" onClick={() => void logout()}>Salir</button>
              </div>
            </aside>
          </>
        )}
        <div className="al-content">
          <nav className="al-tabs al-no-print">
            {(['caja', 'stock', 'ventas'] as const).filter((t) => can(t)).map((t) => (
              <button key={t} type="button" className={`al-tab ${tab === t ? 'al-tab-active' : ''}`} onClick={() => setTab(t)}>
                {{ caja: 'Caja', stock: 'Stock', ventas: 'Ventas' }[t]}
              </button>
            ))}
            {tab === 'caja' && (
              <button type="button" className="al-btn al-btn-ico al-split-btn" aria-label="Vista dividida: carrito arriba, productos abajo" aria-pressed={splitView} onClick={() => setSplitView((v) => !v)}>
                {splitView ? (
                  /* Vista dividida ACTIVA: columna izquierda partida en dos + checkout vertical */
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                    <rect x="3" y="4" width="7" height="6" rx="1.5" />
                    <rect x="3" y="14" width="7" height="6" rx="1.5" />
                    <rect x="14" y="4" width="7" height="16" rx="2" />
                  </svg>
                ) : (
                  /* Vista normal ACTIVA: columna de productos + checkout al costado */
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                    <rect x="3" y="3" width="9" height="18" rx="2" />
                    <rect x="15" y="3" width="5" height="18" rx="2" />
                  </svg>
                )}
              </button>
            )}
            {tab === 'caja' && !shift && (
              <button type="button" className="al-btn al-btn-primary al-cta-btn" onClick={() => setOpenForm({ float: '' })}>Abrir caja</button>
            )}
            {tab === 'caja' && shift && shiftStale && (
              <button type="button" className="al-btn al-btn-primary al-cta-btn" onClick={() => setOpenForm({ float: '' })}>Abrir caja nueva</button>
            )}
            {tab === 'caja' && (
              <button type="button" className="al-btn al-parked-btn" onClick={() => setParkOpen(true)}>
                Carritos en pausa
                {parked.length > 0 && <span className="al-parked-count">{parked.length}</span>}
              </button>
            )}
          </nav>
          <main className="al-main">
        {tab === 'caja' && (
          <div className={`al-pos-grid ${splitView ? 'al-pos-split' : ''}`}>
            <div className="al-left-col">
              {splitView && (
                <section className="al-panel al-panel-lines">{renderCartLines()}</section>
              )}
              <section className={`al-panel al-panel-prod ${prodView === 'grid' ? 'al-view-grid' : 'al-view-list'}`}>
              <div className="al-shift-bar">
                {shift ? (
                  <>
                    <span className="al-badge al-badge-on">Caja abierta · inicial {fmtARS(shift.opening_float)} · turno de {shift.user_id ? shiftNames[shift.user_id] ?? '…' : '—'}{shiftStale ? ` · abierta desde ${fmtFecha(shift.opened_at)}` : ''}</span>
                    <span className="al-shift-movs">
                      <button type="button" className="al-btn al-btn-ico" aria-label="Egreso" onClick={() => setMovForm({ kind: 'out', amount: '', reason: '' })}>−$</button>
                      <button type="button" className="al-btn al-btn-ico" aria-label="Ingreso" onClick={() => setMovForm({ kind: 'in', amount: '', reason: '' })}>+$</button>
                    </span>
                    <button type="button" className="al-btn al-btn-danger" onClick={() => setCloseForm({ counted: '' })}>Cerrar caja</button>
                  </>
                ) : (
                  <>
                    <span className="al-badge">Caja cerrada</span>
                  </>
                )}
                <label className="al-shift-till" style={{ marginLeft: 'auto' }}>
                  Caja
                  <select
                    className="al-input"
                    style={{ width: 'auto', padding: '4px 8px' }}
                    value={till}
                    onChange={(e) => setTill(Number(e.target.value))}
                    aria-label="Caja"
                  >
                    {Array.from({ length: 20 }, (_, i) => i + 1).map((n) => (
                      <option key={n} value={n}>{n}</option>
                    ))}
                  </select>
                </label>
                <span className="al-shift-movs">
                  <button type="button" className={`al-btn al-btn-ico ${prodView === 'grid' ? 'al-ico-on' : ''}`} aria-label="Vista de tarjetas" onClick={() => setProdView('grid')}><LayoutGrid size={15} /></button>
                  <button type="button" className={`al-btn al-btn-ico ${prodView === 'lista' ? 'al-ico-on' : ''}`} aria-label="Vista de lista" onClick={() => setProdView('lista')}><List size={15} /></button>
                </span>
              </div>
              <div className="al-scan-row">
                <input
                  ref={scanRef}
                  className="al-scan-input"
                  value={scan}
                  onChange={(e) => setScan(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter') return;
                    // este Enter ya lo consumió el campo: el handler global no debe cobrar/escanear de nuevo
                    e.stopPropagation();
                    if (!scan.trim() && pos.cart.length) void onCobrar();
                    else onScanEnter();
                  }}
                  placeholder="Escaneá, escribí el código o buscá…"
                  autoFocus
                  aria-label="Código de barras o búsqueda de producto"
                />
                <button type="button" className="al-btn al-btn-ico" aria-label="Abrir cámara" onClick={() => setScannerOpen(true)}><Camera size={16} /></button>
                <button type="button" className="al-btn al-add-btn" onClick={() => setAddForm({ codigo: '', nombre: '', marca: '', precio: '', stock: '' })}><span>+</span><span className="al-add-text"> Producto</span></button>
              </div>
              {/* Solo scrollea esta zona: la barra de turno, el escáner y la
                  búsqueda quedan fijos arriba del panel de productos. */}
              <div className="al-prod-scroll">
              {filtered.length === 0 ? (
                <p className="al-hint" style={{ marginTop: 12 }}>
                  {pos.products.length === 0
                    ? 'Todavía no hay productos: escaneá un código para dar de alta el primero.'
                    : 'Sin resultados para esa búsqueda.'}
                </p>
              ) : prodView === 'grid' ? (
                <div className="al-grid">
                  {filtered.map((p) => (
                    <button key={p.id} type="button" className="al-prod" onClick={() => pos.addToCart(p)}>
                      <span className="al-prod-nombre">{p.nombre}</span>
                      <span className="al-prod-meta">
                        <span className="al-prod-precio">{fmtARS(p.precio)}</span>
                        <span className={p.stock <= p.stock_minimo ? 'al-prod-low' : ''}>stock {p.stock}</span>
                      </span>
                    </button>
                  ))}
                </div>
              ) : (
                <div className="al-lista">
                  {filtered.map((p) => (
                    <button key={p.id} type="button" className="al-lista-row" onClick={() => pos.addToCart(p)}>
                      <span>{p.nombre}</span>
                      <span className="al-lista-right">
                        <span className="al-lista-precio">{fmtARS(p.precio)}</span>
                        <span className={p.stock <= p.stock_minimo ? 'al-prod-low' : 'al-lista-stock'}>stock {p.stock}</span>
                      </span>
                    </button>
                  ))}
                </div>
              )}
              </div>
            </section>
            </div>

            <section className="al-panel al-panel-cart">
              <div className="al-cart-head">
                <h3>Carrito ({pos.cart.length})</h3>
                <button
                  type="button"
                  className="al-btn al-btn-ico"
                  aria-label={cartOpen ? 'Ocultar líneas del carrito' : 'Mostrar líneas del carrito'}
                  onClick={() => setCartOpen((v) => !v)}
                >
                  <ChevronDown size={14} style={{ transform: cartOpen ? 'none' : 'rotate(-90deg)' }} />
                </button>
              </div>
              {renderCartLines()}
              {/* En mobile las líneas SIEMPRE viven acá (el panel-lines de la
                  columna izquierda se oculta <900px); en desktop dividido el
                  CSS esconde este bloque y muestra .al-panel-lines. */}

              {/* Checkout SIEMPRE activo: con el carrito vacío se puede
                  preseleccionar la forma de pago; campos y acciones quedan
                  griseados hasta que se cargue algo. */}
              <div className="al-checkout">
              <div className="al-pay-chips">
                {['efectivo', 'transferencia', 'tarjeta', 'mixto', 'fiado'].map((m) => (
                  <button key={m} type="button" className={`al-chip ${method === m ? 'al-chip-active' : ''}`} onClick={() => setMethod(m)}>
                    {m}
                  </button>
                ))}
              </div>
              {method === 'fiado' && (
                <div className={`al-field ${pos.cart.length === 0 ? 'al-field-dim' : ''}`}>
                  <label>Cliente (fiado)</label>
                  <input className="al-input" disabled={pos.cart.length === 0} list="al-customer-list" value={cliente} onChange={(e) => setCliente(e.target.value)} placeholder="Nombre del cliente" />
                  <datalist id="al-customer-list">
                    {customers.map((c) => (
                      <option key={c.id} value={c.name} />
                    ))}
                  </datalist>
                </div>
              )}
              <div className={`al-field ${pos.cart.length === 0 ? 'al-field-dim' : ''}`}>
                <label>Descuento</label>
                <input className="al-input" disabled={pos.cart.length === 0} value={descuento} onChange={(e) => setDescuento(e.target.value)} onFocus={() => setNumTarget('descuento')} placeholder="0" inputMode="decimal" />
              </div>
              {method !== 'fiado' && (
                <div className={`al-field ${pos.cart.length === 0 ? 'al-field-dim' : ''}`}>
                  <label>Efectivo recibido (cambio)</label>
                  <input className="al-input" disabled={pos.cart.length === 0} value={pagado} onChange={(e) => setPagado(e.target.value)} onFocus={() => setNumTarget('pagado')} placeholder={String(total)} inputMode="decimal" />
                </div>
              )}
              <div className={`al-totales ${pos.cart.length === 0 ? 'al-field-dim' : ''}`}>
                <div className="al-totales-row"><span>Subtotal</span><span>{fmtARS(subtotal)}</span></div>
                {desc > 0 && <div className="al-totales-row"><span>Descuento</span><span>−{fmtARS(desc)}</span></div>}
                <div className="al-totales-row al-totales-row-total"><span>Total</span><span>{fmtARS(total)}</span></div>
                {method !== 'fiado' && pagado.trim() !== '' && !Number.isNaN(Number(pagado)) && Number(pagado) > total && (
                  <div className="al-totales-row"><span>Vuelto</span><span>{fmtARS(Number(pagado) - total)}</span></div>
                )}
              </div>
              <div className="al-checkout-actions" style={{ display: 'flex' }}>
                <button type="button" className="al-btn al-btn-primary al-btn-lg" style={{ flex: 1 }} disabled={pos.busy || pos.cart.length === 0} onClick={() => void onCobrar()}>
                  {pos.busy ? 'Cobrando…' : `Cobrar ${fmtARS(total)}`}
                </button>
                <button type="button" className="al-btn" disabled={pos.cart.length === 0} onClick={parkCart}>Pausar</button>
                <button type="button" className="al-btn al-btn-danger" disabled={pos.cart.length === 0} onClick={() => { playClick(); pos.clearCart(); }}>Vaciar</button>
                {pos.cart.length > 0 && (
                  <button type="button" className="al-btn al-kp-toggle" aria-label="Mostrar u ocultar teclado numérico" aria-pressed={keypadOpen} onClick={() => setKeypadOpen((v) => !v)}>⌗</button>
                )}
              </div>
              {pos.cart.length > 0 && (
                <div className={`al-keypad ${keypadOpen ? 'al-kp-open' : ''}`}>
                  <div className="al-kp-head">
                    <button
                      type="button"
                      className="al-btn al-btn-ico"
                      aria-label={keypadOpen ? 'Ocultar teclado' : 'Mostrar teclado'}
                      onClick={() => setKeypadOpen((v) => !v)}
                    >
                      {keypadOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                    </button>
                  </div>
                  {keypadOpen && (
                    <div className="al-keypad-grid">
                      {['7', '8', '9', '4', '5', '6', '1', '2', '3', '0', '.', '⌫'].map((k) => (
                        <button key={k} type="button" className="al-keypad-key" onClick={() => padPress(k === '⌫' ? 'back' : k)}>
                          {k}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
              </div>
              </section>

          </div>
        )}

        {tab === 'stock' && (
          <section className="al-panel">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <h3>Stock del negocio</h3>
              <span style={{ display: 'inline-flex', gap: 8 }}>
                <button type="button" className="al-btn" onClick={() => setAddForm({ codigo: '', nombre: '', marca: '', precio: '', stock: '' })}>+ Producto</button>
                <button type="button" className="al-btn" onClick={() => setImportOpen(true)}>Importar</button>
                <button type="button" className="al-btn" onClick={() => { setExportScope('productos'); setExportOpen(true); }}>Exportar</button>
              </span>
            </div>
            <div className="al-chips" style={{ marginTop: 8 }}>
              <button type="button" className={`al-chip ${stockView === 'lista' ? 'al-chip-active' : ''}`} onClick={() => setStockView('lista')}>Productos</button>
              <button type="button" className={`al-chip ${stockView === 'historial' ? 'al-chip-active' : ''}`} onClick={() => setStockView('historial')}>Historial</button>
            </div>
            {stockView === 'lista' && (<>
            <div className="al-scan-row" style={{ marginTop: 10 }}>
              <input
                ref={stockScanRef}
                className="al-scan-input"
                value={stockSearch}
                onChange={(e) => setStockSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter') return;
                  const code = stockSearch.trim();
                  if (!code) return;
                  // código exacto (escaneo o escrito): abrir ajuste directo
                  const p = pos.products.find((x) => x.codigo === code || x.codigo_interno === code);
                  if (p) {
                    setAdjustForm({ product: p, cantidad: String(p.stock), motivo: '' });
                  } else {
                    // código inexistente: alta rápida con el código precargado
                    setStockSearch('');
                    setAddForm({ codigo: code, nombre: '', marca: '', precio: '', stock: '' });
                  }
                }}
                placeholder="Buscá por nombre o código; escaneá para ajustar su stock…"
                aria-label="Buscar o escanear en stock"
              />
            </div>
            {(() => {
              const low = pos.products.filter((p) => p.activo && p.stock <= p.stock_minimo);
              if (!low.length) return null;
              return (
                <div className="al-parked-wrap">
                  <h3 style={{ margin: '4px 0 6px' }}>A reponer ({low.length})</h3>
                  {low.map((p) => (
                    <div key={p.id} className="al-parked-row">
                      <span>{p.nombre} · stock {p.stock} / mín {p.stock_minimo}</span>
                      <button type="button" className="al-btn" onClick={() => setAdjustForm({ product: p, cantidad: String(p.stock), motivo: '' })}>Reponer</button>
                    </div>
                  ))}
                </div>
              );
            })()}
            <table className="al-table">
              <thead>
                <tr>
                  <th>
                    <button type="button" className="al-sort-th" onClick={() => setStockSort((s) => (s.key === 'nombre' ? { key: 'nombre', dir: s.dir === 1 ? -1 : 1 } : { key: 'nombre', dir: 1 }))}>
                      Producto{stockSort.key === 'nombre' ? (stockSort.dir === 1 ? ' ↑' : ' ↓') : ''}
                    </button>
                  </th>
                  <th>Código</th>
                  <th>
                    <button type="button" className="al-sort-th" onClick={() => setStockSort((s) => (s.key === 'precio' ? { key: 'precio', dir: s.dir === 1 ? -1 : 1 } : { key: 'precio', dir: 1 }))}>
                      Precio{stockSort.key === 'precio' ? (stockSort.dir === 1 ? ' ↑' : ' ↓') : ''}
                    </button>
                  </th>
                  <th>
                    <button type="button" className="al-sort-th" onClick={() => setStockSort((s) => (s.key === 'stock' ? { key: 'stock', dir: s.dir === 1 ? -1 : 1 } : { key: 'stock', dir: 1 }))}>
                      Stock{stockSort.key === 'stock' ? (stockSort.dir === 1 ? ' ↑' : ' ↓') : ''}
                    </button>
                  </th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {stockFiltered.map((p) => (
                  <tr
                    key={p.id}
                    className={`al-stock-row ${selProds.includes(p.id) ? 'al-row-selected' : ''}`}
                    onClick={(e) => {
                      if ((e.target as HTMLElement).closest('button')) return;
                      setSelProds((s) => (s.includes(p.id) ? s.filter((x) => x !== p.id) : [...s, p.id]));
                    }}
                  >
                    <td>{p.nombre}</td>
                    <td className="al-code-cell">{p.codigo}</td>
                    <td className="al-price-cell">{fmtARS(p.precio)}</td>
                    <td className={p.stock <= p.stock_minimo ? 'al-prod-low' : ''}>{p.stock}</td>
                    <td>
                      <span className="al-row-actions">
                        <button type="button" className="al-btn al-btn-ico" aria-label={`Ajustar ${p.nombre}`} title="Ajustar" onClick={(e) => { e.stopPropagation(); setAdjustForm({ product: p, cantidad: String(p.stock), motivo: '' }); }}>
                          <Pencil size={14} />
                        </button>
                        <button type="button" className="al-btn al-btn-ico" aria-label={`Eliminar ${p.nombre}`} onClick={(e) => { e.stopPropagation(); void doDelete([p.id]); }}><Trash2 size={14} /></button>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {selProds.length > 0 && (
              <div className="al-del-bar al-no-print">
                <button type="button" className="al-btn al-btn-danger" onClick={() => void doDelete(selProds)}>
                  Eliminar ({selProds.length})
                </button>
              </div>
            )}
            {stockFiltered.length === 0 && <p className="al-hint">{pos.products.length === 0 ? 'Sin productos todavía.' : 'Sin resultados para esa búsqueda.'}</p>}
            </>)}
            {stockView === 'historial' && (<>
            <div className="al-parked-wrap" style={{ marginTop: 12 }}>
              <h3 style={{ margin: '0 0 4px' }}>Historial de ajustes de stock</h3>
              {stockAdj.length === 0 && <p className="al-hint">Sin ajustes registrados.</p>}
              {stockAdj.map((a) => (
                <div key={a.id} className="al-ticket-line">
                  <span>{fmtFecha(a.created_at)} · {a.product_name}: {a.old_quantity} → {a.new_quantity} · {a.reason}</span>
                  <span>{a.user_name}</span>
                </div>
              ))}
            </div>
            </>)}
          </section>
        )}

        {tab === 'ventas' && (
          <section className="al-panel">
            <h3>Ventas recientes</h3>
            {todayStats && (
              <div className="al-summary">
                <div className="al-summary-item"><span>Hoy</span><strong>{todayStats.count} ventas</strong></div>
                <div className="al-summary-item"><span>Total</span><strong>{fmtARS(todayStats.total)}</strong></div>
                {Object.entries(todayStats.byMethod).map(([m, v]) => (
                  <div key={m} className="al-summary-item"><span>{m}</span><strong>{fmtARS(v)}</strong></div>
                ))}
              </div>
            )}
            {!pos.online && <p className="al-hint">Sin conexión: se muestran las ventas guardadas localmente cuando sincronices.</p>}
            <div className="al-chips" style={{ marginBottom: 8 }}>
              <button type="button" className={`al-chip ${ventasView === 'activas' ? 'al-chip-active' : ''}`} onClick={() => setVentasView('activas')}>Activas</button>
              <button type="button" className={`al-chip ${ventasView === 'historial' ? 'al-chip-active' : ''}`} onClick={() => setVentasView('historial')}>Historial (anuladas)</button>
            </div>
            <table className="al-table">
              <thead>
                <tr>
                  <th>
                    <button type="button" className="al-sort-th" onClick={() => setVentasSort((s) => (s.key === 'fecha' ? { key: 'fecha', dir: s.dir === 1 ? -1 : 1 } : { key: 'fecha', dir: -1 }))}>
                      Fecha{ventasSort.key === 'fecha' ? (ventasSort.dir === 1 ? ' ↑' : ' ↓') : ''}
                    </button>
                  </th>
                  <th>
                    <button type="button" className="al-sort-th" onClick={() => setVentasSort((s) => (s.key === 'caja' ? { key: 'caja', dir: s.dir === 1 ? -1 : 1 } : { key: 'caja', dir: 1 }))}>
                      Caja{ventasSort.key === 'caja' ? (ventasSort.dir === 1 ? ' ↑' : ' ↓') : ''}
                    </button>
                  </th>
                  <th>{ventasView === 'historial' ? 'Motivo / anuló' : (
                    <button type="button" className="al-sort-th" onClick={() => setVentasSort((s) => (s.key === 'metodo' ? { key: 'metodo', dir: s.dir === 1 ? -1 : 1 } : { key: 'metodo', dir: 1 }))}>
                      Método{ventasSort.key === 'metodo' ? (ventasSort.dir === 1 ? ' ↑' : ' ↓') : ''}
                    </button>
                  )}</th>
                  <th>
                    <button type="button" className="al-sort-th" onClick={() => setVentasSort((s) => (s.key === 'total' ? { key: 'total', dir: s.dir === 1 ? -1 : 1 } : { key: 'total', dir: -1 }))}>
                      Total{ventasSort.key === 'total' ? (ventasSort.dir === 1 ? ' ↑' : ' ↓') : ''}
                    </button>
                  </th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {shownSales.map((s) => (
                  <React.Fragment key={s.id}>
                    <tr>
                      <td>{fmtFecha(ventasView === 'historial' && s.voided_at ? s.voided_at : s.created_at)}</td>
                      <td>Caja {s.till ?? 1}</td>
                      <td>{ventasView === 'historial'
                        ? <span>{s.void_reason?.trim() || 'sin motivo'} · anuló {s.voided_by ? memberNames[s.voided_by] ?? '—' : '—'}</span>
                        : (s.status === 'voided' ? <span className="al-badge">anulada</span> : s.payment_method)}</td>
                      <td>{fmtARS(Number(s.total))}</td>
                      <td>
                        <span className="al-row-actions">
                          <button type="button" className="al-btn al-btn-ico" aria-label={openSaleId === s.id ? 'Ocultar detalle' : 'Ver detalle'} onClick={() => void toggleSaleDetail(s.id)}>
                            {openSaleId === s.id ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                          </button>
                          <button type="button" className="al-btn al-btn-ico" aria-label="Ticket de venta" title="Ticket" onClick={() => void openReceiptFromSale(s.id)}><Receipt size={14} /></button>
                          {s.status === 'completed' && (almBiz?.role === 'OWNER' || almBiz?.role === 'ADMIN') && (
                            <button type="button" className="al-btn al-btn-ico al-btn-danger" aria-label="Anular venta" title="Anular" onClick={() => setVoidForm({ saleId: s.id, reason: '' })}><Trash2 size={14} /></button>
                          )}
                        </span>
                      </td>
                    </tr>
                    {openSaleId === s.id && (
                      <tr className="al-sale-detail">
                        <td colSpan={5}>
                          {saleLinesLoading === s.id && <p className="al-hint">Cargando detalle…</p>}
                          {saleLines[s.id]?.map((l, i) => (
                            <div key={i} className="al-ticket-line"><span>{l.cantidad}× {l.nombre}</span><span>{fmtARS(l.subtotal)}</span></div>
                          ))}
                          {saleLines[s.id]?.length === 0 && saleLinesLoading !== s.id && <p className="al-hint">Sin detalle.</p>}
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                ))}
              </tbody>
            </table>
            {sales.length === 0 && <p className="al-hint">Sin ventas registradas.</p>}
          </section>
        )}

        {tab === 'clientes' && (
          <section className="al-panel">
            <h3>Clientes (fiado)</h3>
            {!pos.online && <p className="al-hint">Sin conexión: los saldos se actualizan al sincronizar.</p>}
            <table className="al-table">
              <thead>
                <tr>
                  <th>Cliente</th>
                  <th>Deuda</th>
                  <th>Última actividad</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {balances.map((b) => (
                  <tr key={b.customer_id}>
                    <td>{b.name}</td>
                    <td className={b.debt > 0 ? 'al-prod-low' : ''}>{fmtARS(b.debt)}</td>
                    <td>{b.last_at ? fmtFecha(b.last_at) : '—'}</td>
                    <td>
                      {b.debt > 0 && (
                        <button type="button" className="al-btn" onClick={() => setPayForm({ customer: b, amount: '' })}>Cobrar</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {balances.length === 0 && <p className="al-hint">Sin clientes con fiado todavía. Vendé en fiado y acá aparece la deuda.</p>}
            {balances.length > 0 && (
              <div className="al-summary" style={{ marginTop: 10 }}>
                <div className="al-summary-item"><span>Deuda total</span><strong>{fmtARS(balances.reduce((s, b) => s + Math.max(0, b.debt), 0))}</strong></div>
              </div>
            )}
          </section>
        )}

        {tab === 'tareas' && (
          // Mismo tablero que Agenda, con la paleta del POS (se remapean
          // las variables del tema del tablero a las del almacenes).
          <div
            style={{
              '--ed-paper': 'var(--al-bg)',
              '--ed-surface': 'var(--al-surface)',
              '--ed-surface-hover': 'var(--al-primary-soft)',
              '--ed-hairline': 'var(--al-hairline)',
              '--ed-ink': 'var(--al-ink)',
              '--ed-ink-soft': 'var(--al-ink-soft)',
              '--ed-muted': 'var(--al-ink-soft)',
              '--color-accent-fill': 'var(--al-primary)',
            } as React.CSSProperties}
          >
            <TodosBoard />
          </div>
        )}

        {tab === 'reportes' && (
          <section className="al-panel">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <h3 style={{ margin: 0 }}>Reporte por día</h3>
              <button type="button" className="al-btn" onClick={() => { setExportScope('reporte'); setExportOpen(true); }}>Exportar</button>
            </div>
            <div className="al-field" style={{ maxWidth: 240 }}>
              <label>Día</label>
              <DayPicker value={reportDay} onChange={setReportDay} />
              <button type="button" className="al-btn" style={{ marginTop: 6 }} onClick={() => setReportDay(localToday)}>Hoy</button>
            </div>
            {!pos.online && <p className="al-hint">Sin conexión: el reporte se actualiza al reconectar.</p>}
            {(() => {
              const tills = Array.from(new Set([...reportSales.map((s) => s.till), ...reportShifts.map((s) => s.till)])).sort((a, b) => a - b);
              const grand = reportSales.reduce((s, r) => s + Number(r.total), 0);
              return (
                <>
                  <div className="al-summary">
                    <div className="al-summary-item"><span>Total del día</span><strong>{fmtARS(grand)}</strong></div>
                    <div className="al-summary-item"><span>Ventas</span><strong>{reportSales.length}</strong></div>
                    {reportVoided.count > 0 && (
                      <div className="al-summary-item"><span>Anuladas</span><strong>{reportVoided.count} · {fmtARS(reportVoided.total)}</strong></div>
                    )}
                  </div>
                  {tills.map((t) => {
                    const sals = reportSales.filter((r) => r.till === t);
                    const tTotal = sals.reduce((s, r) => s + Number(r.total), 0);
                    const byM: Record<string, number> = {};
                    for (const r of sals) byM[r.payment_method] = (byM[r.payment_method] ?? 0) + Number(r.total);
                    const shs = reportShifts.filter((r) => r.till === t);
                    return (
                      <div key={t} className="al-panel" style={{ marginTop: 10, padding: 12 }}>
                        <strong>Caja {t}</strong>
                        <div className="al-summary">
                          <div className="al-summary-item"><span>Ventas</span><strong>{sals.length} · {fmtARS(tTotal)}</strong></div>
                          {Object.entries(byM).map(([m, v]) => (
                            <div key={m} className="al-summary-item"><span>{m}</span><strong>{fmtARS(v)}</strong></div>
                          ))}
                        </div>
                        {shs.map((sh) => {
                          const dif = sh.difference ?? 0;
                          return (
                            <div key={sh.id} className="al-shift-row">
                              <div className="al-shift-row-when">
                                <span className="al-shift-row-dates">
                                  {fmtFecha(sh.opened_at)}
                                  {sh.closed_at ? ` → ${fmtFecha(sh.closed_at)}` : ' → abierto'}
                                </span>
                                <span className={`al-shift-pill ${sh.closed_at ? (sh.counted_cash == null ? 'al-shift-pill-auto' : 'al-shift-pill-closed') : 'al-shift-pill-open'}`}>
                                  {sh.closed_at ? (sh.counted_cash == null ? 'Auto' : 'Cerrado') : 'Abierto'}
                                </span>
                              </div>
                              <div className="al-shift-row-nums">
                                {sh.closed_at ? (
                                  sh.counted_cash == null ? (
                                    <span className="al-shift-row-note">sin conteo físico</span>
                                  ) : (
                                    <>
                                      <span>esp <b>{fmtARS(sh.expected_cash)}</b></span>
                                      <span>cont <b>{fmtARS(sh.counted_cash)}</b></span>
                                      <span className={dif < 0 ? 'al-dif-neg' : dif > 0 ? 'al-dif-pos' : undefined}>dif <b>{fmtARS(dif)}</b></span>
                                    </>
                                  )
                                ) : (
                                  <span>inicial <b>{fmtARS(sh.opening_float)}</b></span>
                                )}
                              </div>
                            </div>
                          );
                        })}
                        {shs.length === 0 && <p className="al-hint">Sin turnos ese día.</p>}
                      </div>
                    );
                  })}
                </>
              );
            })()}
          </section>
        )}

        {tab === 'equipo' && (
          <section className="al-panel">
            <h3>Equipo</h3>
            {!pos.online && <p className="al-hint">Sin conexión.</p>}
            {almBiz?.role === 'OWNER' && (
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
                <input
                  className="al-input"
                  style={{ flex: 1, minWidth: 200 }}
                  placeholder="Email del empleado (debe tener cuenta Neudi)"
                  value={memberForm?.email ?? ''}
                  onChange={(e) => setMemberForm({ email: e.target.value, role: memberForm?.role ?? 'STAFF' })}
                />
                <select
                  className="al-input"
                  style={{ width: 'auto' }}
                  value={memberForm?.role ?? 'STAFF'}
                  onChange={(e) => setMemberForm({ email: memberForm?.email ?? '', role: e.target.value as 'STAFF' | 'ADMIN' })}
                >
                  <option value="STAFF">STAFF</option>
                  <option value="ADMIN">ADMIN</option>
                </select>
                <button type="button" className="al-btn al-btn-primary" onClick={() => void doAddMember()}>Agregar</button>
              </div>
            )}
            <table className="al-table">
              <thead>
                <tr>
                  <th>Nombre</th>
                  <th>Email</th>
                  <th>Rol</th>
                  <th>Accesos</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {members.map((m) => (
                  <tr key={m.user_id}>
                    <td>{m.full_name}</td>
                    <td>{m.email}</td>
                    <td>{m.role}</td>
                    <td>
                      {almBiz?.role === 'OWNER' && m.user_id !== user?.id && (
                        <span className="al-perms">
                          {SECTIONS.map((s) => {
                            const p = permsMap[m.user_id] ?? [...SECTIONS];
                            return (
                              <button
                                key={s}
                                type="button"
                                className={`al-chip al-chip-sm ${p.includes(s) ? 'al-chip-active' : ''}`}
                                onClick={() => void togglePerm(m.user_id, s)}
                                aria-label={`Acceso a ${s}`}
                              >
                                {s}
                              </button>
                            );
                          })}
                        </span>
                      )}
                    </td>
                    <td>
                      {almBiz?.role === 'OWNER' && m.user_id !== user?.id && (
                        <button type="button" className="al-btn al-btn-danger" onClick={() => void doRemoveMember(m.user_id)}>Quitar</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {members.length === 0 && <p className="al-hint">Sin miembros todavía.</p>}
            <p className="al-hint" style={{ marginTop: 8 }}>
              Cada turno queda a nombre de quien lo abre (la caja se asigna al empleado al abrir su turno).
            </p>
          </section>
        )}
          </main>
        </div>
      </div>

      {pos.notice && pos.notice.kind === 'err' && (
        <div className="al-notice-pop al-no-print" role="alert" onClick={() => pos.setNotice(null)}>
          {pos.notice.text}
        </div>
      )}
      {pos.notice && pos.notice.kind !== 'err' && (
        <div className={`al-notice ${pos.notice.kind === 'ok' ? 'al-notice-ok' : pos.notice.kind === 'warn' ? 'al-notice-warn' : ''} al-no-print`} role="status">
          {pos.notice.text}
        </div>
      )}

      <InvitationBanner />

      {scannerOpen && (
        <ScannerModal
          onScan={(text) => {
            setScannerOpen(false);
            void pos.addByCode(text, handleMiss);
            focusScan();
          }}
          onClose={() => { setScannerOpen(false); focusScan(); }}
        />
      )}

      {addForm && (
        <div className="al-modal-backdrop al-no-print" role="dialog" aria-label="Agregar producto">
          <div className="al-modal">
            <div className="al-modal-head">
              <h3>Nuevo producto</h3>
              <button type="button" onClick={() => { setAddForm(null); focusScan(); }} aria-label="Cerrar"><X size={16} /></button>
            </div>
            <div className="al-field">
              <label>Código de barras / interno</label>
              <input className="al-input" value={addForm.codigo} onChange={(e) => setAddForm({ ...addForm, codigo: e.target.value })} autoFocus />
            </div>
            <div className="al-field">
              <label>Nombre</label>
              <input className="al-input" value={addForm.nombre} onChange={(e) => setAddForm({ ...addForm, nombre: e.target.value })} />
            </div>
            <div className="al-field">
              <label>Marca (opcional)</label>
              <input className="al-input" value={addForm.marca} onChange={(e) => setAddForm({ ...addForm, marca: e.target.value })} />
            </div>
            <div className="al-field">
              <label>Precio de venta</label>
              <input className="al-input" value={addForm.precio} onChange={(e) => setAddForm({ ...addForm, precio: e.target.value })} inputMode="decimal" />
            </div>
            <div className="al-field">
              <label>Stock inicial</label>
              <input className="al-input" value={addForm.stock} onChange={(e) => setAddForm({ ...addForm, stock: e.target.value })} inputMode="numeric" />
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
              <button type="button" className="al-btn al-btn-primary" style={{ flex: 1 }} onClick={() => void submitAdd()}>Agregar</button>
              <button type="button" className="al-btn" onClick={() => { setAddForm(null); focusScan(); }}>Cancelar</button>
            </div>
          </div>
        </div>
      )}

      {adjustForm && (
        <div className="al-modal-backdrop al-no-print" role="dialog" aria-label="Ajustar stock">
          <div className="al-modal">
            <div className="al-modal-head">
              <h3>Ajustar stock · {adjustForm.product.nombre}</h3>
              <button type="button" onClick={() => setAdjustForm(null)} aria-label="Cerrar"><X size={16} /></button>
            </div>
            <div className="al-field">
              <label>Nuevo stock</label>
              <div className="al-adjust-row">
                <span className="al-adjust-group">
                  <button type="button" className="al-btn al-btn-ico" onClick={() => bumpStock(-5)} aria-label="Restar 5">−5</button>
                  <button type="button" className="al-btn al-btn-ico" onClick={() => bumpStock(-1)} aria-label="Restar 1">−1</button>
                </span>
                <input className="al-input" value={adjustForm.cantidad} onChange={(e) => setAdjustForm({ ...adjustForm, cantidad: e.target.value })} inputMode="numeric" autoFocus />
                <span className="al-adjust-group">
                  <button type="button" className="al-btn al-btn-ico" onClick={() => bumpStock(1)} aria-label="Sumar 1">+1</button>
                  <button type="button" className="al-btn al-btn-ico" onClick={() => bumpStock(5)} aria-label="Sumar 5">+5</button>
                </span>
              </div>
            </div>
            <div className="al-field">
              <label>Motivo</label>
              <input className="al-input" value={adjustForm.motivo} onChange={(e) => setAdjustForm({ ...adjustForm, motivo: e.target.value })} placeholder="Corrección, merma, inventario…" />
              <div className="al-chips">
                {['Reposición', 'Caducado', 'Merma', 'Corrección', 'Devolución'].map((m) => (
                  <button
                    key={m}
                    type="button"
                    className={`al-chip al-chip-sm ${adjustForm.motivo.toLowerCase() === m.toLowerCase() ? 'al-chip-active' : ''}`}
                    onClick={() => setAdjustForm({ ...adjustForm, motivo: m })}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
              <button type="button" className="al-btn al-btn-primary" style={{ flex: 1 }} onClick={() => void submitAdjust()}>Guardar</button>
              <button type="button" className="al-btn" onClick={() => setAdjustForm(null)}>Cancelar</button>
            </div>
          </div>
        </div>
      )}

      {openForm && (
        <div className="al-modal-backdrop al-no-print" role="dialog" aria-label="Abrir caja">
          <div className="al-modal">
            <div className="al-modal-head">
              <h3>Abrir caja</h3>
              <button type="button" onClick={() => setOpenForm(null)} aria-label="Cerrar"><X size={16} /></button>
            </div>
            <div className="al-field">
              <label>Efectivo inicial</label>
              <input className="al-input" value={openForm.float} onChange={(e) => setOpenForm({ float: e.target.value })} placeholder="0" inputMode="decimal" autoFocus />
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
              <button type="button" className="al-btn al-btn-primary" style={{ flex: 1 }} onClick={() => void doOpenShift()}>Abrir</button>
              <button type="button" className="al-btn" onClick={() => setOpenForm(null)}>Cancelar</button>
            </div>
          </div>
        </div>
      )}

      {movForm && (
        <div className="al-modal-backdrop al-no-print" role="dialog" aria-label="Movimiento de caja">
          <div className="al-modal">
            <div className="al-modal-head">
              <h3>{movForm.kind === 'in' ? 'Ingreso' : 'Egreso'} de caja</h3>
              <button type="button" onClick={() => setMovForm(null)} aria-label="Cerrar"><X size={16} /></button>
            </div>
            <div className="al-field">
              <label>Importe</label>
              <input className="al-input" value={movForm.amount} onChange={(e) => setMovForm({ ...movForm, amount: e.target.value })} placeholder="0" inputMode="decimal" autoFocus />
            </div>
            <div className="al-field">
              <label>Motivo</label>
              <input className="al-input" value={movForm.reason} onChange={(e) => setMovForm({ ...movForm, reason: e.target.value })} placeholder="Compra de mercadería, pago a proveedor…" />
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
              <button type="button" className="al-btn al-btn-primary" style={{ flex: 1 }} onClick={() => void doMovement()}>Registrar</button>
              <button type="button" className="al-btn" onClick={() => setMovForm(null)}>Cancelar</button>
            </div>
          </div>
        </div>
      )}

      {parkOpen && (
        <div className="al-modal-backdrop al-no-print" role="dialog" aria-label="Carritos en pausa">
          <div className="al-modal">
            <div className="al-modal-head">
              <h3>Carritos en pausa ({parked.length})</h3>
              <button type="button" onClick={() => setParkOpen(false)} aria-label="Cerrar"><X size={16} /></button>
            </div>
            {parked.length === 0 && <p className="al-hint">No hay carritos guardados.</p>}
            {parked.map((c) => (
              <div key={c.id} className="al-parked-row">
                <span>
                  {c.items[0]?.nombre}
                  {c.items.length > 1 ? ` +${c.items.length - 1}` : ''} · {fmtARS(c.items.reduce((s, i) => s + i.precio * i.cantidad, 0))} · caja {c.till}
                </span>
                <span style={{ display: 'inline-flex', gap: 6 }}>
                  <button type="button" className="al-btn" onClick={() => { resumeCart(c); setParkOpen(false); }}>Retomar</button>
                  <button type="button" className="al-btn al-btn-danger" onClick={() => setParked((p) => p.filter((x) => x.id !== c.id))}>Borrar</button>
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {voidForm && (
        <div className="al-modal-backdrop al-no-print" role="dialog" aria-label="Anular venta">
          <div className="al-modal">
            <div className="al-modal-head">
              <h3>Anular venta</h3>
              <button type="button" onClick={() => setVoidForm(null)} aria-label="Cerrar"><X size={16} /></button>
            </div>
            <p className="al-hint">Se marca la venta como anulada y el stock se repone. El saldo fiado del cliente se recalcula solo.</p>
            <div className="al-field">
              <label>Motivo</label>
              <input className="al-input" value={voidForm.reason} onChange={(e) => setVoidForm({ ...voidForm, reason: e.target.value })} placeholder="Ej: cobro equivocado" autoFocus />
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
              <button type="button" className="al-btn al-btn-danger" style={{ flex: 1 }} onClick={() => void doVoid()}>Anular venta</button>
              <button type="button" className="al-btn" onClick={() => setVoidForm(null)}>Cancelar</button>
            </div>
          </div>
        </div>
      )}

      {closeForm && (
        <div className="al-modal-backdrop al-no-print" role="dialog" aria-label="Cerrar caja">
          <div className="al-modal">
            <div className="al-modal-head">
              <h3>Cerrar caja</h3>
              <button type="button" onClick={() => setCloseForm(null)} aria-label="Cerrar"><X size={16} /></button>
            </div>
            <div className="al-field">
              <label>Efectivo contado</label>
              <input className="al-input" value={closeForm.counted} onChange={(e) => setCloseForm({ counted: e.target.value })} placeholder="0" inputMode="decimal" autoFocus />
            </div>
            <p className="al-hint">El esperado se calcula solo: inicial + ingresos − egresos + ventas en efectivo.</p>
            <p className="al-hint">Período: {shift ? fmtFecha(shift.opened_at) : '—'} hasta ahora.</p>
            {closeDays.length > 1 && closeDays.map((d) => (
              <div key={d.day} className="al-ticket-line"><span>{d.day}</span><span>{d.count} ventas · {fmtARS(d.total)}</span></div>
            ))}
            <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
              <button type="button" className="al-btn al-btn-danger" style={{ flex: 1 }} onClick={() => void doCloseShift()}>Cerrar turno</button>
              <button type="button" className="al-btn" onClick={() => setCloseForm(null)}>Cancelar</button>
            </div>
          </div>
        </div>
      )}

      {closeReport && (
        <div className="al-modal-backdrop al-no-print" role="dialog" aria-label="Arqueo de caja">
          <div className="al-modal">
            <div className="al-modal-head">
              <h3>Arqueo de caja</h3>
              <button type="button" onClick={() => setCloseReport(null)} aria-label="Cerrar"><X size={16} /></button>
            </div>
            <div className="al-ticket-line"><span>Ventas</span><span>{closeReport.sales_count} · {fmtARS(closeReport.total_sales)}</span></div>
            <div className="al-ticket-line"><span>Efectivo</span><span>{fmtARS(closeReport.cash_sales)}</span></div>
            <div className="al-ticket-line"><span>Transferencia</span><span>{fmtARS(closeReport.transfer_sales)}</span></div>
            <div className="al-ticket-line"><span>Tarjeta</span><span>{fmtARS(closeReport.card_sales)}</span></div>
            <div className="al-ticket-line"><span>Fiado</span><span>{fmtARS(closeReport.fiado_sales)}</span></div>
            <div className="al-ticket-line"><span>Ingresos / egresos</span><span>{fmtARS(closeReport.movements_in)} / {fmtARS(closeReport.movements_out)}</span></div>
            <div className="al-ticket-sep" />
            <div className="al-ticket-line"><span>Esperado</span><span>{fmtARS(closeReport.expected)}</span></div>
            <div className="al-ticket-line"><span>Contado</span><span>{fmtARS(closeReport.counted)}</span></div>
            <div className="al-ticket-line"><strong>Diferencia</strong><strong>{fmtARS(closeReport.difference)}</strong></div>
            <div style={{ display: 'flex', marginTop: 12 }}>
              <button type="button" className="al-btn al-btn-primary" style={{ flex: 1 }} onClick={() => setCloseReport(null)}>Listo</button>
            </div>
          </div>
        </div>
      )}

      {payForm && (
        <div className="al-modal-backdrop al-no-print" role="dialog" aria-label="Cobrar fiado">
          <div className="al-modal">
            <div className="al-modal-head">
              <h3>Cobrar a {payForm.customer.name}</h3>
              <button type="button" onClick={() => setPayForm(null)} aria-label="Cerrar"><X size={16} /></button>
            </div>
            <div className="al-field">
              <label>Importe (debe {fmtARS(payForm.customer.debt)})</label>
              <input className="al-input" value={payForm.amount} onChange={(e) => setPayForm({ ...payForm, amount: e.target.value })} placeholder="0" inputMode="decimal" autoFocus />
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
              <button type="button" className="al-btn al-btn-primary" style={{ flex: 1 }} onClick={() => void doPayment()}>Registrar pago</button>
              <button type="button" className="al-btn" onClick={() => setPayForm(null)}>Cancelar</button>
            </div>
          </div>
        </div>
      )}

      {importOpen && (
        <div className="al-modal-backdrop al-no-print" role="dialog" aria-label="Importar XLSX">
          <div className="al-modal" style={{ maxWidth: 720 }}>
            <div className="al-modal-head">
              <h3>Importar productos (XLSX)</h3>
              <button type="button" onClick={() => { setImportOpen(false); focusScan(); }} aria-label="Cerrar"><X size={16} /></button>
            </div>
            <p className="al-hint">
              Columnas reconocidas: código, nombre, marca, presentación, precio, costo, stock, stock mínimo (también en inglés).
              El stock se fija al alta; al re-importar no se pisa el stock existente.
            </p>
            <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
              <button
                type="button"
                className="al-btn"
                onClick={() => {
                  const wb = XLSX.utils.book_new();
                  XLSX.utils.book_append_sheet(
                    wb,
                    XLSX.utils.aoa_to_sheet([
                      ['codigo', 'nombre', 'marca', 'presentacion', 'precio', 'costo', 'stock', 'stock_minimo'],
                      ['7791234567890', 'Ejemplo producto', 'Marca', '1L', 1000, 700, 10, 3],
                    ]),
                    'productos'
                  );
                  XLSX.writeFile(wb, 'plantilla-productos.xlsx');
                }}
              >
                Descargar plantilla
              </button>
            </div>
            <input
              type="file"
              accept=".xlsx,.xls,.csv,.tsv,.md,.txt"
              className="al-input"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void onImportFile(f);
              }}
            />
            <p className="al-hint">Acepta XLSX, XLS, CSV/TSV de Google Sheets y tablas Markdown.</p>
            <label className="al-checkrow">
              <input
                type="checkbox"
                checked={importZeroStock}
                onChange={(e) => setImportZeroStock(e.target.checked)}
              />
              Importar todo con stock 0 (para cargar la lista sin stock inicial)
            </label>
            {importRows.length > 0 && (
              <>
                <table className="al-table" style={{ marginTop: 10 }}>
                  <thead>
                    <tr>
                      <th>Código</th>
                      <th>Nombre</th>
                      <th>Marca</th>
                      <th>Precio</th>
                      <th>Stock</th>
                    </tr>
                  </thead>
                  <tbody>
                    {importRows.slice(0, 8).map((r, i) => (
                      <tr key={i}>
                        <td>{r.codigo}</td>
                        <td>{r.nombre}</td>
                        <td>{r.marca}</td>
                        <td>{r.precio}</td>
                        <td>{r.stock}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
                  <button type="button" className="al-btn al-btn-primary" style={{ flex: 1 }} onClick={() => void doImport()}>
                    Importar {importRows.length} productos
                  </button>
                  <button type="button" className="al-btn" onClick={() => { setImportOpen(false); setImportRows([]); }}>Cancelar</button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {exportOpen && (
        <div className="al-modal-backdrop" role="dialog" aria-label="Exportar">
          <div className="al-modal">
            <div className="al-modal-head">
              <h3>Exportar</h3>
              <button type="button" onClick={() => setExportOpen(false)} aria-label="Cerrar"><X size={16} /></button>
            </div>
            <p className="al-hint" style={{ marginTop: 0 }}>
              {exportScope === 'productos' ? 'Lista completa de productos con stock.' : 'Resumen por caja, turnos, movimientos y todas las ventas del día.'}
            </p>
            <div className="al-field">
              <label>Formato</label>
              <div className="al-chips">
                <button type="button" className="al-chip" onClick={() => doExport('xlsx')}>XLSX</button>
                <button type="button" className="al-chip" onClick={() => doExport('csv')}>Google Sheets (CSV)</button>
                <button type="button" className="al-chip" onClick={() => doExport('md')}>Markdown</button>
                <button type="button" className="al-chip" onClick={() => doExport('pdf')}>PDF</button>
              </div>
            </div>
            <p className="al-hint">El reporte incluye resumen por caja, turnos, movimientos y todas las ventas. PDF abre la ventana de impresión (elegí "Guardar como PDF").</p>
          </div>
        </div>
      )}

      {receipt && (
        <div className="al-modal-backdrop" role="dialog" aria-label="Ticket de venta">
          <div className="al-modal">
            <div id="al-ticket" className="al-ticket">
              <h4>{receipt.negocio}</h4>
              <div className="al-ticket-line"><span>{fmtFecha(receipt.fecha)}</span><span>Caja {receipt.till ?? 1}{receipt.offline ? ' · OFFLINE' : ` · ${receipt.method}`}</span></div>
              {receipt.cliente && <div className="al-ticket-line"><span>Cliente: {receipt.cliente}</span></div>}
              <div className="al-ticket-sep" />
              {receipt.lines.map((l, i) => (
                <div key={i} className="al-ticket-line">
                  <span>{l.cantidad} × {l.nombre}</span>
                  <span>{fmtARS(l.subtotal)}</span>
                </div>
              ))}
              <div className="al-ticket-sep" />
              <div className="al-ticket-line"><span>Subtotal</span><span>{fmtARS(receipt.subtotal)}</span></div>
              {receipt.descuento > 0 && <div className="al-ticket-line"><span>Descuento</span><span>−{fmtARS(receipt.descuento)}</span></div>}
              <div className="al-ticket-line"><strong>Total</strong><strong>{fmtARS(receipt.total)}</strong></div>
              {receipt.method !== 'fiado' && <div className="al-ticket-line"><span>Pagado</span><span>{fmtARS(receipt.pagado)}</span></div>}
              {receipt.method !== 'fiado' && receipt.pagado > receipt.total && <div className="al-ticket-line"><span>Vuelto</span><span>{fmtARS(receipt.pagado - receipt.total)}</span></div>}
              <div className="al-ticket-sep" />
              <div style={{ textAlign: 'center' }}>¡Gracias por su compra!</div>
            </div>
            <div className="al-no-print" style={{ display: 'flex', gap: 8, marginTop: 12 }}>
              <button type="button" className="al-btn al-btn-primary" style={{ flex: 1 }} onClick={() => window.print()}>Imprimir</button>
              <button type="button" className="al-btn" onClick={() => { setReceipt(null); focusScan(); }}>Cerrar</button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}