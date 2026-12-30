/**
 * ====================================================================
 * CARNES PREMIUM — SISTEMA INTEGRAL UNIFICADO
 * 1 Ticket = 1 Fila (Por Pesar -> Pesado / Retirado -> Entregado / Cobrado)
 * Sincronización bidireccional en tiempo real con Google Sheets
 * ====================================================================
 */

// Helper para obtener la URL de Google Apps Script (desde config.js o localStorage)
const getInitialApiUrl = () => {
  if (typeof CONFIG !== 'undefined' && CONFIG.SHEETS_API_URL && CONFIG.SHEETS_API_URL.trim() !== '') {
    return CONFIG.SHEETS_API_URL.trim();
  }
  return localStorage.getItem('sheets_api_url') || '';
};

const AppState = {
  productos: [],
  clientes: [],
  ventas: [],       // Cada elemento es 1 Ticket completo (con su array items[])
  proveedor: [],    // Cuenta corriente Lucas (ordenada cronológicamente)
  ofertas: [],
  activeStage: 'por_pesar', // 'por_pesar' | 'pesados' | 'deuda' | 'todos'
  builderItems: [],         // Cortes editables dentro del modal TicketBuilder
  lastSavedTicket: null,
  sheetsApiUrl: getInitialApiUrl(),
  isSyncing: false,
  charts: {
    monthly: null,
    cuts: null
  }
};

// Formateadores
const formatMoney = (val) => {
  return new Intl.NumberFormat('es-AR', {
    style: 'currency',
    currency: 'ARS',
    maximumFractionDigits: 0
  }).format(val || 0);
};

const roundMoney = (n) => {
  const r = Math.round((Number(n) || 0) * 100) / 100;
  return Math.abs(r) < 0.01 ? 0 : r;
};

const roundKilos = (n) => {
  const r = Math.round((Number(n) || 0) * 1000) / 1000;
  return Math.abs(r) < 0.0001 ? 0 : r;
};

const formatDateAR = (dateStr) => {
  if (!dateStr) return '';
  if (typeof dateStr !== 'string') dateStr = String(dateStr);
  if (dateStr.includes('/')) return dateStr;
  const parts = dateStr.split('T')[0].split('-');
  if (parts.length === 3 && parts[0].length === 4) {
    return `${parts[2].padStart(2, '0')}/${parts[1].padStart(2, '0')}/${parts[0]}`;
  }
  return dateStr;
};

const getMesNombre = (fechaStr) => {
  const meses = ["", "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
  if (!fechaStr || !fechaStr.includes('-')) return meses[new Date().getMonth() + 1];
  const mIdx = parseInt(fechaStr.split('-')[1], 10);
  return meses[mIdx] || 'Diciembre';
};

// ====================================================================
// INICIALIZACIÓN
// ====================================================================
document.addEventListener('DOMContentLoaded', async () => {
  initTabs();
  initDateDisplays();
  await loadInitialData();
  setupEventListeners();

  renderTickets();
  renderProveedor();
  renderDashboard();
  setTimeout(renderCharts, 150);
  renderCortesCatalog();
  renderOffersList();
  renderClientes();
  checkConnectionStatus();

  if (AppState.sheetsApiUrl) {
    syncFromSheetsSilently();
  }
  initAutoSync();

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(err => console.log('SW error:', err));
  }
});

// ====================================================================
// 1. NAVEGACIÓN POR PESTAÑAS
// ====================================================================
function switchTab(targetTabId) {
  const navButtons = document.querySelectorAll('.nav-item, .nav-trigger');
  const tabContents = document.querySelectorAll('.tab-content');

  navButtons.forEach(b => b.classList.remove('active'));
  tabContents.forEach(c => c.classList.remove('active'));

  document.querySelectorAll(`[data-tab="${targetTabId}"]`).forEach(el => el.classList.add('active'));
  const targetTab = document.getElementById(targetTabId);
  if (targetTab) targetTab.classList.add('active');

  if (targetTabId === 'tab-tickets') renderTickets();
  if (targetTabId === 'tab-lucas') renderProveedor();
  if (targetTabId === 'tab-dashboard') {
    renderDashboard();
    setTimeout(renderCharts, 120);
  }
  if (targetTabId === 'tab-cortes') {
    renderOffersList();
    renderCortesCatalog();
  }
  if (targetTabId === 'tab-clientes') renderClientes();
}

function initTabs() {
  document.querySelectorAll('.nav-item, .nav-trigger').forEach(btn => {
    btn.addEventListener('click', () => {
      const targetTabId = btn.getAttribute('data-tab');
      if (targetTabId) switchTab(targetTabId);
    });
  });
}

function initDateDisplays() {
  const d = new Date();
  const isoToday = d.toISOString().split('T')[0];
  const dateStr = d.toLocaleDateString('es-AR', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
  const el = document.getElementById('currentDateDisplay');
  if (el) el.textContent = dateStr.charAt(0).toUpperCase() + dateStr.slice(1);

  const provFecha = document.getElementById('provFecha');
  if (provFecha && !provFecha.value) provFecha.value = isoToday;
}

// ====================================================================
// 2. CARGA DE DATOS, NORMALIZADORES & CONSOLIDACIÓN 1 FILA POR TICKET
// ====================================================================
async function loadInitialData() {
  try {
    const localVentas = localStorage.getItem('carniceria_ventas');
    const localClientes = localStorage.getItem('carniceria_clientes');
    const localProductos = localStorage.getItem('carniceria_productos');
    const localProveedor = localStorage.getItem('carniceria_proveedor') || localStorage.getItem('carniceria_lucas');
    const localOfertas = localStorage.getItem('carniceria_ofertas');

    if (localVentas && localClientes && localProductos) {
      AppState.ventas = consolidateTicketsList(JSON.parse(localVentas));
      AppState.clientes = JSON.parse(localClientes).map(normalizeClient);
      AppState.productos = JSON.parse(localProductos).map(normalizeProduct);
      AppState.proveedor = localProveedor ? JSON.parse(localProveedor).map(normalizeMovimientoLucas) : [];
      AppState.ofertas = localOfertas ? JSON.parse(localOfertas) : [];

      // Proteger histórico base de ventas.json si faltara algún ticket antiguo
      try {
        const vtaRes = await fetch('./database/ventas.json').then(r => r.json()).catch(() => []);
        if (Array.isArray(vtaRes) && vtaRes.length > 0) {
          const baseTickets = consolidateTicketsList(vtaRes);
          const existingIds = new Set(AppState.ventas.map(v => String(v.id_ticket || v.id)));
          const ticketKey = (v) => `${v.fecha || ''}|${(v.cliente || '').toLowerCase().trim()}`;
          const existingKeys = new Set(AppState.ventas.map(ticketKey));
          let added = false;

          baseTickets.forEach(t => {
            if (!existingIds.has(String(t.id_ticket)) && !existingKeys.has(ticketKey(t))) {
              AppState.ventas.push(t);
              added = true;
            }
          });
          if (added) {
            AppState.ventas.sort((a, b) => (b.fecha || '').localeCompare(a.fecha || ''));
            saveLocalData();
          }
        }
      } catch (err) {
        console.warn('Sync fallback ventas.json error:', err);
      }
    } else {
      const [prodRes, cliRes, vtaRes, provRes, ofRes] = await Promise.all([
        fetch('./database/productos.json').then(r => r.json()).catch(() => []),
        fetch('./database/clientes.json').then(r => r.json()).catch(() => []),
        fetch('./database/ventas.json').then(r => r.json()).catch(() => []),
        fetch('./database/proveedor.json').then(r => r.json()).catch(() => []),
        fetch('./database/ofertas.json').then(r => r.json()).catch(() => [])
      ]);

      AppState.productos = prodRes.map(normalizeProduct);
      AppState.clientes = cliRes.map(normalizeClient);
      AppState.ventas = consolidateTicketsList(vtaRes);
      AppState.proveedor = provRes.map(normalizeMovimientoLucas);
      AppState.ofertas = ofRes;
      saveLocalData();
    }

    recalculateProveedorBalances();
    calculateClientBalances();
    populateProductSelects();
    populateClientDatalists();
    populatePeriodFilters(true);
  } catch (error) {
    console.error('Error cargando base de datos inicial:', error);
  }
}

function normalizeClient(c) {
  const nombre = (c.cliente || c.nombre || '').trim();
  const tel = String(c.teléfono_contacto || c.telefono_contacto || c.teléfono || c.telefono || '');
  const cleanTel = tel.replace(/[^0-9]/g, '');
  const tipoRaw = (c.tipo || c.tipo_cliente || c.canal || 'Minorista').toString().trim().toLowerCase();
  return {
    id: String(c.id || Date.now() + Math.random()),
    nombre,
    tipo: tipoRaw === 'mayorista' ? 'Mayorista' : 'Minorista',
    telefono: tel,
    telefono_whatsapp: cleanTel,
    domicilio: (c.domicilio || c.dirección || c.direccion || '').trim(),
    notas: (c.notas || c.observaciones || '').trim(),
    saldo: Number(c.saldo) || 0
  };
}

function normalizeProduct(p) {
  const costo = Number(p.costo_kg || p.costo_x_kg || p['costo_x_kg_(lucas)'] || p.costo || 0);
  const precio = Number(p.precio_kg || p.precio_x_kg || p['precio_x_kg_(vta)'] || p.precio || 0);
  const precioMayorista = Number(p.precio_mayorista || p.mayorista || p['precio_mayorista_($/kg)'] || p.precio_mayorista_kg || 0);
  const ganancia = Number(p.ganancia_kg || p.ganancia_x_kg || 0) || (precio - costo);
  return {
    id: String(p.id || p.corte || Date.now() + Math.random()),
    corte: (p.corte || p.producto || p.nombre || '').trim(),
    costo_kg: costo,
    precio_kg: precio,
    precio_mayorista: precioMayorista,
    ganancia_kg: ganancia,
    notas: p.notas || ''
  };
}

function normalizeMovimientoLucas(m) {
  return {
    id: String(m.id || Date.now() + Math.random()),
    fecha: m.fecha ? String(m.fecha).split('T')[0] : '',
    concepto: (m.concepto || 'Movimiento').toString().trim(),
    medio_pago: (m.medio_d_pago || m.medio_pago || 'MercadoPago').toString().trim(),
    pago_a_proveedor: roundMoney(m.pague || m.pago_a_proveedor || m.pago || 0),
    costo_carne: roundMoney(m.costo_carne || m['le_debo_esto_tiene_q_ser_igual_a_tu_costo_'] || m.costo || 0),
    saldo: roundMoney(m.saldo || 0),
    notas: (m.notas || '').toString().trim()
  };
}

function normalizeSingleTicket(t) {
  let items = [];
  if (Array.isArray(t.items) && t.items.length > 0) {
    items = t.items.map(it => ({
      corte: (it.corte || '').trim(),
      kg_vendidos: roundKilos(it.kg_vendidos || 0),
      costo_x_kg: roundMoney(it.costo_x_kg || 0),
      costo_total: roundMoney(it.costo_total || (Number(it.kg_vendidos || 0) * Number(it.costo_x_kg || 0))),
      precio_x_kg: roundMoney(it.precio_x_kg || 0),
      subtotal: roundMoney(it.subtotal || it.subtotal_venta || (Number(it.kg_vendidos || 0) * Number(it.precio_x_kg || 0))),
      ganancia_neta: roundMoney(it.ganancia_neta || 0)
    }));
  } else if (t.items_json && typeof t.items_json === 'string') {
    try {
      const parsed = JSON.parse(t.items_json);
      if (Array.isArray(parsed)) items = parsed;
    } catch (e) {}
  }

  if (items.length === 0 && t.corte) {
    const kg = roundKilos(t.kg_vendidos || t.kg_totales || 0);
    const costoKg = roundMoney(t.costo_x_kg || 0);
    const precioKg = roundMoney(t.precio_x_kg || 0);
    const sub = roundMoney(t.subtotal_venta || t.subtotal || (kg * precioKg) || t.total_venta || t.total_ticket || 0);
    items = [{
      corte: (t.corte || '').trim(),
      kg_vendidos: kg,
      costo_x_kg: costoKg,
      costo_total: roundMoney(t.costo_total || (kg * costoKg)),
      precio_x_kg: precioKg,
      subtotal: sub,
      ganancia_neta: roundMoney(t.ganancia_neta || 0)
    }];
  }

  const fecha = t.fecha ? String(t.fecha).split('T')[0] : new Date().toISOString().split('T')[0];
  const fechaEntrega = t.fecha_entrega ? String(t.fecha_entrega).split('T')[0] : fecha;
  const kgTotal = roundKilos(items.reduce((a, b) => a + (Number(b.kg_vendidos) || 0), 0) || t.kg_vendidos || t.kg_totales || 0);
  const costoTotal = roundMoney(items.reduce((a, b) => a + (Number(b.costo_total) || 0), 0) || t.costo_total || 0);
  const subtotalVenta = roundMoney(items.reduce((a, b) => a + (Number(b.subtotal) || 0), 0) || t.subtotal_venta || t.subtotal || t.total_venta || t.total_ticket || 0);
  const descuento = roundMoney(t.descuento_ticket || t.descuento || 0);
  const totalTicket = roundMoney(t.total_ticket !== undefined && t.total_ticket !== '' ? t.total_ticket : (t.total_venta !== undefined ? t.total_venta : (subtotalVenta - descuento)));
  const margenBruto = roundMoney(subtotalVenta - costoTotal);
  let gananciaNeta = t.ganancia_neta !== undefined && t.ganancia_neta !== '' ? roundMoney(t.ganancia_neta) : roundMoney(totalTicket - costoTotal);
  if (fecha <= '2026-06-22' && t.ganancia_neta === undefined) {
    gananciaNeta = roundMoney((totalTicket - costoTotal) * 0.5);
  }

  let estadoEntrega = (t.estado_entrega || 'Entregado').toString().trim();
  const estLow = estadoEntrega.toLowerCase();
  if (estLow.includes('por pesar') || estLow === 'pendiente') estadoEntrega = 'Por Pesar';
  else if (estLow.includes('pesado')) estadoEntrega = 'Pesado';
  else estadoEntrega = 'Entregado';

  const recibido = t.monto_recibido !== undefined && t.monto_recibido !== ''
    ? roundMoney(t.monto_recibido)
    : (estadoEntrega === 'Entregado' ? totalTicket : 0);

  const saldo = t.saldo_cliente !== undefined && t.saldo_cliente !== ''
    ? roundMoney(t.saldo_cliente)
    : roundMoney(totalTicket - recibido);

  const detalleCortes = t.detalle_cortes || (items.length > 0 ? items.map(it => `${it.corte} (${it.kg_vendidos} Kg)`).join(' + ') : (t.corte || 'Carne'));

  const retStr = String(t.retirado_lucas || '').trim().toUpperCase();
  const retiradoLucas = t.retirado_lucas === true || retStr === 'SI' || retStr === 'TRUE' || (estadoEntrega === 'Entregado' && t.retirado_lucas === undefined);

  const pdlStr = String(t.pago_directo_lucas || '').trim().toUpperCase();
  const pagoDirectoLucas = t.pago_directo_lucas === true || pdlStr === 'SI' || pdlStr === 'TRUE';

  const idTicket = String(t.id_ticket || t.id || ('TCK-' + Date.now().toString().slice(-6)));

  return {
    id: idTicket,
    id_ticket: idTicket,
    fecha,
    fecha_entrega: fechaEntrega,
    mes: t.mes || getMesNombre(fecha),
    cliente: (t.cliente || '').trim(),
    items,
    detalle_cortes: detalleCortes,
    corte: detalleCortes,
    kg_vendidos: kgTotal,
    costo_total: costoTotal,
    subtotal_venta: subtotalVenta,
    descuento_ticket: descuento,
    total_ticket: totalTicket,
    total_venta: totalTicket,
    margen_bruto: margenBruto,
    ganancia_neta: gananciaNeta,
    etapa_margen: t.etapa_margen || (fecha <= '2026-06-22' ? '50% Compartida' : '100% Directa'),
    canal: ((t.canal || 'Minorista').toString().trim().toLowerCase() === 'mayorista') ? 'Mayorista' : 'Minorista',
    estado_entrega: estadoEntrega,
    retirado_lucas: retiradoLucas,
    pago_directo_lucas: pagoDirectoLucas,
    medio_pago: t.medio_pago || 'MercadoPago',
    cobro_efectivo: roundMoney(t.cobro_efectivo || 0),
    cobro_digital: roundMoney(t.cobro_digital || 0),
    monto_recibido: recibido,
    saldo_cliente: saldo,
    estado_pago: saldo === 0 ? 'Pagó' : (saldo < 0 ? 'A favor' : 'Saldo Pendiente'),
    observaciones: (t.observaciones || '').trim()
  };
}

/**
 * Si existen filas partidas por corte (formato viejo), las agrupa limpiamente en 1 Ticket = 1 Fila.
 */
function consolidateTicketsList(rawList) {
  if (!Array.isArray(rawList) || rawList.length === 0) return [];

  // Si ya vienen consolidados (tienen items[] o detalle_cortes/items_json), normalizar directo
  const groups = new Map();
  rawList.forEach((r, idx) => {
    const hasItems = (Array.isArray(r.items) && r.items.length > 0) || (typeof r.items_json === 'string' && r.items_json.startsWith('['));
    if (hasItems) {
      const nt = normalizeSingleTicket(r);
      groups.set(nt.id_ticket, [nt]);
    } else {
      const tkRaw = String(r.id_ticket || '');
      const key = tkRaw.startsWith('TCK-')
        ? tkRaw
        : `HIST|${r.fecha || ''}|${(r.cliente || '').trim().toLowerCase()}|${tkRaw || idx}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(r);
    }
  });

  const out = [];
  let seq = 1;
  for (const [, rows] of groups.entries()) {
    if (rows.length === 1 && (Array.isArray(rows[0].items) && rows[0].items.length > 0)) {
      out.push(normalizeSingleTicket(rows[0]));
      continue;
    }

    const first = rows[0];
    const isRealTicket = String(first.id_ticket || '').startsWith('TCK-');
    const idTicket = isRealTicket
      ? String(first.id_ticket)
      : `TCK-${(first.fecha || '2026').replace(/-/g, '')}-${String(seq++).padStart(3, '0')}`;

    const items = rows.map(r => {
      const kg = roundKilos(r.kg_vendidos || 0);
      const costoKg = roundMoney(r.costo_x_kg || 0);
      const precioKg = roundMoney(r.precio_x_kg || 0);
      const sub = roundMoney(r.subtotal_venta || (kg * precioKg) || r.total_venta || 0);
      return {
        corte: (r.corte || '').trim(),
        kg_vendidos: kg,
        costo_x_kg: costoKg,
        costo_total: roundMoney(r.costo_total || (kg * costoKg)),
        precio_x_kg: precioKg,
        subtotal: sub,
        ganancia_neta: roundMoney(r.ganancia_neta || 0)
      };
    });

    const subtotalVenta = roundMoney(items.reduce((a, b) => a + b.subtotal, 0));
    const descuento = roundMoney(first.descuento_ticket || 0);
    const totalTicket = isRealTicket
      ? roundMoney(first.total_ticket || (subtotalVenta - descuento))
      : roundMoney(rows.reduce((a, b) => a + Number(b.total_venta || b.subtotal_venta || 0), 0));

    const recibido = isRealTicket
      ? roundMoney(first.monto_recibido !== undefined ? first.monto_recibido : totalTicket)
      : roundMoney(rows.reduce((a, b) => a + Number(b.monto_recibido !== undefined ? b.monto_recibido : (b.total_venta || 0)), 0));

    const merged = normalizeSingleTicket({
      ...first,
      id: idTicket,
      id_ticket: idTicket,
      items,
      subtotal_venta: subtotalVenta,
      descuento_ticket: descuento,
      total_ticket: totalTicket,
      total_venta: totalTicket,
      ganancia_neta: roundMoney(items.reduce((a, b) => a + b.ganancia_neta, 0)),
      monto_recibido: recibido,
      saldo_cliente: roundMoney(totalTicket - recibido)
    });
    out.push(merged);
  }

  return out.sort((a, b) => (b.fecha || '').localeCompare(a.fecha || ''));
}

function mergeVentasWithSheets(sheetRawList) {
  const sheetTickets = consolidateTicketsList(sheetRawList);
  if (sheetTickets.length === 0) return AppState.ventas;

  // Preservar desglose items[] local si Sheets aún devuelve formato sin ITEMS_JSON (transición previa a actualizar Code.gs)
  const localById = new Map((AppState.ventas || []).map(v => [String(v.id_ticket), v]));
  sheetTickets.forEach(st => {
    const loc = localById.get(String(st.id_ticket));
    if (loc && Array.isArray(loc.items) && loc.items.length > 1 && (!st.items || st.items.length <= 1) && Math.abs((loc.kg_vendidos || 0) - (st.kg_vendidos || 0)) < 0.05) {
      st.items = loc.items;
      st.detalle_cortes = loc.detalle_cortes;
    }
  });

  const hasEarlyHistory = sheetTickets.some(v => v.fecha && v.fecha <= '2026-06-01');
  if (sheetTickets.length >= 150 || hasEarlyHistory) {
    return sheetTickets;
  }

  // Si Sheets tiene menos registros (por ej. solo recientes), conservar histórico previo intacto
  let minSheetDate = '9999-99-99';
  sheetTickets.forEach(v => {
    if (v.fecha && v.fecha < minSheetDate) minSheetDate = v.fecha;
  });

  const sheetIds = new Set(sheetTickets.map(v => String(v.id_ticket)));
  const preservedHist = (AppState.ventas || []).filter(v => {
    if (sheetIds.has(String(v.id_ticket))) return false;
    return !v.fecha || v.fecha < minSheetDate || v.estado_entrega !== 'Entregado';
  });

  return [...sheetTickets, ...preservedHist].sort((a, b) => (b.fecha || '').localeCompare(a.fecha || ''));
}

function calculateClientBalances() {
  const balanceMap = {};
  AppState.ventas.forEach(v => {
    if (!v.cliente) return;
    // Solo computar en cuenta corriente si ya fue Entregado o si ya abonó algo (seña/pago)
    if (v.estado_entrega !== 'Entregado' && (Number(v.monto_recibido) || 0) === 0) return;

    const key = v.cliente.trim().toLowerCase();
    const saldo = roundMoney(v.saldo_cliente || 0);
    balanceMap[key] = roundMoney((balanceMap[key] || 0) + saldo);
  });

  AppState.clientes.forEach(c => {
    if (!c.nombre) return;
    const key = c.nombre.trim().toLowerCase();
    c.saldo = balanceMap[key] !== undefined ? balanceMap[key] : 0;
  });
}

function saveLocalData() {
  localStorage.setItem('carniceria_ventas', JSON.stringify(AppState.ventas));
  localStorage.setItem('carniceria_clientes', JSON.stringify(AppState.clientes));
  localStorage.setItem('carniceria_productos', JSON.stringify(AppState.productos));
  localStorage.setItem('carniceria_proveedor', JSON.stringify(AppState.proveedor));
  localStorage.setItem('carniceria_ofertas', JSON.stringify(AppState.ofertas));
}

// ====================================================================
// 3. SELECTORES & FILTROS
// ====================================================================
function getProductPriceByCanal(prod, canal = 'Minorista') {
  if (!prod) return 0;
  if (canal === 'Mayorista' && Number(prod.precio_mayorista) > 0) {
    return Number(prod.precio_mayorista);
  }
  return Number(prod.precio_kg) || 0;
}

function populateProductSelects(canal = null) {
  const tbAddCorte = document.getElementById('tbAddCorte');
  const offerSelect = document.getElementById('offerCut');
  const activeCanal = canal || (document.getElementById('tbCanal')?.value || 'Minorista');

  if (tbAddCorte) {
    const prevVal = tbAddCorte.value;
    tbAddCorte.innerHTML = '<option value="">Seleccionar corte...</option>' +
      AppState.productos.map(p => {
        const pVal = getProductPriceByCanal(p, activeCanal);
        const tag = (activeCanal === 'Mayorista' && Number(p.precio_mayorista) > 0) ? ' May.' : '';
        return `<option value="${p.corte}">${p.corte} ($ ${Number(pVal).toLocaleString('es-AR')}/Kg${tag})</option>`;
      }).join('');
    if (prevVal) tbAddCorte.value = prevVal;
  }

  if (offerSelect) {
    offerSelect.innerHTML = '<option value="">Seleccionar corte...</option>' +
      AppState.productos.map(p => `<option value="${p.corte}">${p.corte} ($ ${Number(p.precio_kg).toLocaleString('es-AR')}/Kg)</option>`).join('');
  }
}

function populateClientDatalists() {
  const datalist = document.getElementById('clientesDatalist');
  if (!datalist) return;
  datalist.innerHTML = AppState.clientes
    .filter(c => c.nombre)
    .map(c => `<option value="${c.nombre}"></option>`)
    .join('');
}

function populatePeriodFilters(resetSelection = false) {
  const yearSelect = document.getElementById('dashYearFilter');
  const monthSelect = document.getElementById('dashMonthFilter');
  if (!yearSelect || !monthSelect) return;

  const prevYear = yearSelect.value;
  const prevMonth = monthSelect.value;

  const yearsSet = new Set(['2026']);
  AppState.ventas.forEach(v => {
    if (v.fecha) {
      const y = v.fecha.split('-')[0];
      if (y && y.length === 4) yearsSet.add(y);
    }
  });

  const sortedYears = Array.from(yearsSet).sort((a, b) => b.localeCompare(a));
  yearSelect.innerHTML = '';
  yearSelect.appendChild(new Option('Todos los Años', 'all'));
  sortedYears.forEach(y => yearSelect.appendChild(new Option(`Año ${y}`, y)));

  if (!resetSelection && prevYear) {
    yearSelect.value = prevYear;
  } else {
    yearSelect.value = sortedYears.includes('2026') ? '2026' : 'all';
  }

  const selectedYear = yearSelect.value;
  const mesesNombres = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
  const salesCountByMonth = {};
  mesesNombres.forEach(m => salesCountByMonth[m] = 0);

  AppState.ventas.forEach(v => {
    if (v.estado_entrega === 'Por Pesar') return;
    const vDate = v.fecha || '';
    const vYear = vDate ? vDate.split('-')[0] : '2026';
    if (selectedYear === 'all' || vYear === selectedYear) {
      let m = v.mes || getMesNombre(vDate);
      if (m && salesCountByMonth[m] !== undefined) salesCountByMonth[m]++;
    }
  });

  monthSelect.innerHTML = '';
  monthSelect.appendChild(new Option(selectedYear === 'all' ? 'Todo el Histórico (Todos los Meses)' : `Todo el Año (${selectedYear})`, 'all'));

  mesesNombres.forEach(m => {
    const count = salesCountByMonth[m] || 0;
    const label = count > 0 ? `${m} (${count} tickets)` : m;
    monthSelect.appendChild(new Option(label, m));
  });

  const now = new Date();
  const btnCurrentMonth = document.getElementById('btnQuickCurrentMonth');
  if (btnCurrentMonth) {
    btnCurrentMonth.textContent = `⚡ ${mesesNombres[now.getMonth()]} ${now.getFullYear()}`;
  }

  if (!resetSelection && prevMonth) {
    monthSelect.value = prevMonth;
  } else {
    monthSelect.value = 'all'; // Opción A: Todo el Año 2026
  }
}

// ====================================================================
// 4. EVENT LISTENERS GLOBALES
// ====================================================================
function setupEventListeners() {
  // Stage pills en Tickets & Pedidos
  document.querySelectorAll('.stage-pill').forEach(pill => {
    pill.addEventListener('click', () => {
      document.querySelectorAll('.stage-pill').forEach(p => p.classList.remove('active'));
      pill.classList.add('active');
      AppState.activeStage = pill.getAttribute('data-stage');
      renderTickets();
    });
  });

  const searchTicketsInput = document.getElementById('searchTicketsInput');
  if (searchTicketsInput) searchTicketsInput.addEventListener('input', renderTickets);

  const filterTicketDate = document.getElementById('filterTicketDate');
  if (filterTicketDate) filterTicketDate.addEventListener('change', renderTickets);

  // Nuevo Ticket / Pedido
  document.getElementById('btnOpenNewTicket').addEventListener('click', () => openNewTicketModal(''));
  document.getElementById('btnCloseTicketBuilder').addEventListener('click', () => {
    document.getElementById('ticketBuilderModal').classList.remove('active');
  });

  document.getElementById('tbCliente').addEventListener('input', updateTicketBuilderClientAlert);
  document.getElementById('btnTbCanalMinorista').addEventListener('click', () => setTicketBuilderCanal('Minorista', true));
  document.getElementById('btnTbCanalMayorista').addEventListener('click', () => setTicketBuilderCanal('Mayorista', true));
  document.getElementById('tbAddCorte').addEventListener('change', updateTbOfferHint);
  document.getElementById('btnTbAddCorte').addEventListener('click', handleTbAddCorte);
  document.getElementById('tbDescuento').addEventListener('input', updateTicketBuilderTotals);
  document.getElementById('ticketBuilderForm').addEventListener('submit', (e) => {
    e.preventDefault();
    saveTicketBuilder(null);
  });
  document.getElementById('btnTbSaveAndWeigh').addEventListener('click', () => saveTicketBuilder('Pesado'));

  // Copiar Pedido Lucas & Confirmar Retiro a Lucas
  document.getElementById('btnCopiarPedidoFrigo').addEventListener('click', handleCopiarPedidoLucas);
  document.getElementById('btnConfirmarRetiroLucas').addEventListener('click', handleConfirmarRetiroLucas);
  document.getElementById('btnIrARetirosLucas').addEventListener('click', () => {
    AppState.activeStage = 'pesados';
    document.querySelectorAll('.stage-pill').forEach(p => {
      p.classList.toggle('active', p.getAttribute('data-stage') === 'pesados');
    });
    switchTab('tab-tickets');
  });

  // Modal Cobro / Entrega
  document.getElementById('btnCloseCobroModal').addEventListener('click', () => {
    document.getElementById('cobroModal').classList.remove('active');
  });
  document.getElementById('cobroMedioPago').addEventListener('change', toggleCobroMixto);
  document.getElementById('cobroMontoAhora').addEventListener('input', updateCobroPreview);
  document.getElementById('cobroPagoEfectivo').addEventListener('input', updateCobroPreview);
  document.getElementById('cobroPagoDigital').addEventListener('input', updateCobroPreview);
  document.getElementById('btnCobroExacto').addEventListener('click', () => {
    const t = AppState.ventas.find(x => x.id_ticket === document.getElementById('cobroTicketId').value);
    if (!t) return;
    const pend = Math.max(0, roundMoney(t.total_ticket - t.monto_recibido));
    document.getElementById('cobroMontoAhora').value = pend;
    updateCobroPreview();
  });
  document.getElementById('btnCobroCero').addEventListener('click', () => {
    document.getElementById('cobroMontoAhora').value = 0;
    updateCobroPreview();
  });
  document.getElementById('btnCobroAplicarCredito').addEventListener('click', aplicarCreditoEnCobro);
  document.getElementById('cobroForm').addEventListener('submit', (e) => {
    e.preventDefault();
    saveCobroModal(false);
  });
  document.getElementById('btnCobroGuardarYWhatsApp').addEventListener('click', () => saveCobroModal(true));

  // Modal Ticket Digital
  document.getElementById('btnCloseTicket').addEventListener('click', () => {
    document.getElementById('ticketModal').classList.remove('active');
  });
  document.getElementById('btnPrintTicket').addEventListener('click', () => window.print());
  document.getElementById('btnTicketModalWhatsApp').addEventListener('click', () => {
    if (AppState.lastSavedTicket) enviarTicketWhatsApp(AppState.lastSavedTicket.id_ticket);
  });

  // Cuenta Lucas (Proveedor)
  document.getElementById('proveedorForm').addEventListener('submit', handleGuardarMovimientoProveedor);
  document.getElementById('btnSaldarProveedor').addEventListener('click', saldarCuentaProveedor);
  document.getElementById('btnCloseProvEditModal').addEventListener('click', () => {
    document.getElementById('editProvModal').classList.remove('active');
  });
  document.getElementById('provEditForm').addEventListener('submit', handleSaveEditProveedor);
  document.getElementById('btnDeleteProvFromModal').addEventListener('click', handleDeleteProvFromModal);

  // Dashboard Métricas
  const monthFilterEl = document.getElementById('dashMonthFilter');
  const yearFilterEl = document.getElementById('dashYearFilter');
  const canalFilterEl = document.getElementById('dashCanalFilter');
  if (monthFilterEl) monthFilterEl.addEventListener('change', () => { renderDashboard(); renderCharts(); });
  if (yearFilterEl) yearFilterEl.addEventListener('change', () => { populatePeriodFilters(false); renderDashboard(); renderCharts(); });
  if (canalFilterEl) canalFilterEl.addEventListener('change', () => { renderDashboard(); renderCharts(); });

  const btnCurrentMonth = document.getElementById('btnQuickCurrentMonth');
  if (btnCurrentMonth) {
    btnCurrentMonth.addEventListener('click', () => {
      const mesesArr = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
      const now = new Date();
      if (yearFilterEl) yearFilterEl.value = String(now.getFullYear());
      populatePeriodFilters(false);
      if (monthFilterEl) monthFilterEl.value = mesesArr[now.getMonth()];
      renderDashboard();
      renderCharts();
    });
  }
  document.getElementById('btnQuickYear2026').addEventListener('click', () => {
    if (yearFilterEl) yearFilterEl.value = '2026';
    populatePeriodFilters(false);
    if (monthFilterEl) monthFilterEl.value = 'all';
    renderDashboard();
    renderCharts();
  });
  document.getElementById('btnQuickAllTime').addEventListener('click', () => {
    if (yearFilterEl) yearFilterEl.value = 'all';
    populatePeriodFilters(false);
    if (monthFilterEl) monthFilterEl.value = 'all';
    renderDashboard();
    renderCharts();
  });

  document.getElementById('inputMetaGanancia').addEventListener('input', calculateProjectionSimulator);
  document.getElementById('searchVentaInput').addEventListener('input', renderDashboard);
  document.getElementById('filterVentaPago').addEventListener('change', renderDashboard);

  // Clientes
  document.getElementById('searchClienteInput').addEventListener('input', (e) => renderClientes(e.target.value));
  document.getElementById('btnCloseClientModal').addEventListener('click', () => {
    document.getElementById('clientModal').classList.remove('active');
  });
  document.getElementById('btnOpenNewClientModal').addEventListener('click', openNewClientModal);
  document.getElementById('btnCloseClientEditModal').addEventListener('click', () => {
    document.getElementById('clientEditModal').classList.remove('active');
  });
  document.getElementById('clientEditForm').addEventListener('submit', handleSaveClient);

  // Cortes & Ofertas
  document.getElementById('btnOpenNewCutModal').addEventListener('click', openNewCutModal);
  document.getElementById('btnCloseCutModal').addEventListener('click', () => {
    document.getElementById('cutModal').classList.remove('active');
  });
  document.getElementById('cutForm').addEventListener('submit', handleSaveCut);

  document.getElementById('btnOpenNewOfferModal').addEventListener('click', openNewOfferModal);
  document.getElementById('btnCloseOfferModal').addEventListener('click', () => {
    document.getElementById('offerModal').classList.remove('active');
  });
  document.getElementById('offerForm').addEventListener('submit', handleSaveOffer);

  // Ajustes Google Sheets
  const apiInput = document.getElementById('sheetsApiUrlInput');
  if (apiInput) apiInput.value = AppState.sheetsApiUrl;

  document.getElementById('btnGuardarApiUrl').addEventListener('click', () => {
    const val = apiInput.value.trim();
    localStorage.setItem('sheets_api_url', val);
    AppState.sheetsApiUrl = val;
    checkConnectionStatus();
    syncFromSheetsSilently();
    alert('URL guardada. Probando conexión en tiempo real...');
  });
  document.getElementById('btnSyncFromSheets').addEventListener('click', syncFromSheets);
  document.getElementById('btnExportAllToSheets').addEventListener('click', exportarTodasLasVentasASheets);
  document.getElementById('btnExportJson').addEventListener('click', exportarBackupJSON);
}

// ====================================================================
// 5. FLUJO UNIFICADO DE TICKETS & PEDIDOS + RETIROS A LUCAS
// ====================================================================
function syncVentasConSheets() {
  if (!AppState.sheetsApiUrl) return;
  updateStatusBadge('syncing');
  fetch(AppState.sheetsApiUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ action: 'sincronizar_todo_historico', ventas: AppState.ventas })
  })
    .then(r => r.json())
    .then(() => updateStatusBadge('connected'))
    .catch(() => updateStatusBadge('offline'));
}

function renderTickets() {
  const container = document.getElementById('ticketsListContainer');
  const dateSelect = document.getElementById('filterTicketDate');
  const searchQuery = (document.getElementById('searchTicketsInput')?.value || '').toLowerCase().trim();
  if (!container) return;

  const porPesar = AppState.ventas.filter(v => v.estado_entrega === 'Por Pesar');
  const pesados = AppState.ventas.filter(v => v.estado_entrega === 'Pesado');
  const conDeuda = AppState.ventas.filter(v => v.estado_entrega === 'Entregado' && (Number(v.saldo_cliente) || 0) > 0);
  const todos = AppState.ventas;

  // Actualizar contadores en pills
  document.getElementById('pillPorPesar').textContent = `⏳ Por Pesar (${porPesar.length})`;
  document.getElementById('pillPesados').textContent = `⚖️ Pesados / Por Entregar (${pesados.length})`;
  document.getElementById('pillConDeuda').textContent = `🔴 Con Deuda (${conDeuda.length})`;
  document.getElementById('pillTodos').textContent = `📋 Todos (${todos.length})`;

  // Poblar selector de fechas relevantes (para filtrar pedidos/retiros del día)
  const prevDateFilter = dateSelect ? dateSelect.value : 'all';
  if (dateSelect) {
    const datesSet = new Set();
    const basePool = AppState.activeStage === 'por_pesar' ? porPesar : (AppState.activeStage === 'pesados' ? pesados : todos);
    basePool.forEach(t => { if (t.fecha_entrega || t.fecha) datesSet.add(t.fecha_entrega || t.fecha); });
    const sortedDates = Array.from(datesSet).sort((a, b) => b.localeCompare(a)).slice(0, 30);

    dateSelect.innerHTML = '<option value="all">📅 Todas las fechas</option>';
    sortedDates.forEach(dt => {
      dateSelect.appendChild(new Option(`📅 ${formatDateAR(dt)}`, dt));
    });
    dateSelect.value = sortedDates.includes(prevDateFilter) ? prevDateFilter : 'all';
  }
  const activeDateFilter = dateSelect ? dateSelect.value : 'all';

  // Panel "Lista para Pedir a Lucas" (solo en Por Pesar)
  const frigoPanel = document.getElementById('frigoSummaryPanel');
  const frigoCutsContainer = document.getElementById('frigoCutsContainer');
  if (frigoPanel && frigoCutsContainer) {
    if (AppState.activeStage === 'por_pesar') {
      frigoPanel.style.display = 'block';
      const paraPedir = porPesar.filter(t => activeDateFilter === 'all' || (t.fecha_entrega || t.fecha) === activeDateFilter);
      const tally = {};
      let totalKg = 0;
      paraPedir.forEach(t => {
        (t.items || []).forEach(it => {
          if (!it.corte) return;
          tally[it.corte] = roundKilos((tally[it.corte] || 0) + (Number(it.kg_vendidos) || 0));
          totalKg = roundKilos(totalKg + (Number(it.kg_vendidos) || 0));
        });
      });

      if (Object.keys(tally).length === 0) {
        frigoCutsContainer.innerHTML = '<span style="font-size: 0.85rem; color: var(--text-muted);">No hay tickets en estado "Por Pesar" para esta fecha.</span>';
      } else {
        frigoCutsContainer.innerHTML = Object.entries(tally)
          .map(([corte, kg]) => `<div class="frigo-cut-tag">🥩 ${corte}: <strong>${kg.toFixed(2)} Kg</strong></div>`)
          .join('') + `<div class="frigo-cut-tag" style="background: rgba(16, 185, 129, 0.2); border-color: var(--accent-green);">TOTAL: <strong>${totalKg.toFixed(2)} Kg</strong></div>`;
      }
    } else {
      frigoPanel.style.display = 'none';
    }
  }

  // Panel "Confirmar Retiro a Cuenta de Lucas" (en Pesados o si hay retiros pendientes)
  const pendingRetiros = AppState.ventas.filter(v =>
    v.estado_entrega !== 'Por Pesar' &&
    !v.retirado_lucas &&
    (activeDateFilter === 'all' || (v.fecha_entrega || v.fecha) === activeDateFilter)
  );
  const retiroPanel = document.getElementById('retiroLucasPanel');
  const retiroList = document.getElementById('retiroLucasList');
  if (retiroPanel && retiroList) {
    if (AppState.activeStage === 'pesados' && pendingRetiros.length > 0) {
      retiroPanel.style.display = 'block';
      retiroList.innerHTML = '';
      pendingRetiros.forEach(t => {
        const row = document.createElement('label');
        row.className = 'retiro-check-item';
        row.innerHTML = `
          <div style="display: flex; align-items: center; gap: 8px;">
            <input type="checkbox" class="retiro-checkbox" value="${t.id_ticket}" data-costo="${t.costo_total}" checked style="width: 17px; height: 17px;">
            <span><strong>${t.cliente}</strong> (${formatDateAR(t.fecha_entrega || t.fecha)}) — ${t.kg_vendidos} Kg</span>
          </div>
          <strong style="color: var(--accent-amber);">Costo: ${formatMoney(t.costo_total)}</strong>
        `;
        retiroList.appendChild(row);
      });
      retiroList.querySelectorAll('.retiro-checkbox').forEach(cb => cb.addEventListener('change', updateRetiroLucasTotalBtn));
      updateRetiroLucasTotalBtn();
    } else {
      retiroPanel.style.display = 'none';
    }
  }

  // Filtrar lista principal según etapa
  let list = todos;
  let headingText = '📋 Todos los Tickets';
  if (AppState.activeStage === 'por_pesar') {
    list = porPesar;
    headingText = '⏳ Tickets Por Pesar (Pedidos)';
  } else if (AppState.activeStage === 'pesados') {
    list = pesados;
    headingText = '⚖️ Pesados / Listos para Enviar y Entregar';
  } else if (AppState.activeStage === 'deuda') {
    list = conDeuda;
    headingText = '🔴 Entregados con Saldo Pendiente';
  }

  if (activeDateFilter !== 'all') {
    list = list.filter(t => (t.fecha_entrega || t.fecha) === activeDateFilter);
  }

  if (searchQuery) {
    list = list.filter(t =>
      (t.cliente && t.cliente.toLowerCase().includes(searchQuery)) ||
      (t.id_ticket && t.id_ticket.toLowerCase().includes(searchQuery)) ||
      (t.detalle_cortes && t.detalle_cortes.toLowerCase().includes(searchQuery)) ||
      (t.observaciones && t.observaciones.toLowerCase().includes(searchQuery))
    );
  }

  document.getElementById('ticketsStageHeading').textContent = headingText;
  document.getElementById('ticketsStageCountBadge').textContent = `${list.length} Tickets`;

  container.innerHTML = '';
  if (list.length === 0) {
    container.innerHTML = '<div style="text-align: center; color: var(--text-muted); padding: 24px;">No hay tickets en esta vista con los filtros actuales.</div>';
    return;
  }

  list.slice(0, 80).forEach(t => {
    const card = document.createElement('div');
    card.className = 'ticket-row-card';

    let entregaBadge = '<span class="badge badge-green">✅ Entregado</span>';
    if (t.estado_entrega === 'Por Pesar') entregaBadge = '<span class="badge badge-yellow">⏳ Por Pesar</span>';
    else if (t.estado_entrega === 'Pesado') entregaBadge = '<span class="badge badge-blue">⚖️ Pesado</span>';

    let pagoBadge = '';
    if (t.estado_entrega !== 'Por Pesar') {
      const saldo = Number(t.saldo_cliente) || 0;
      if (saldo > 0) pagoBadge = `<span class="badge badge-red">Debe ${formatMoney(saldo)}</span>`;
      else if (saldo < 0) pagoBadge = `<span class="badge badge-green">+${formatMoney(Math.abs(saldo))} a favor</span>`;
      else pagoBadge = '<span class="badge badge-green">Pagado</span>';
    }

    const retiroBadge = (t.estado_entrega !== 'Por Pesar' && !t.retirado_lucas)
      ? '<span class="badge badge-amber">📦 Sin sumar a Lucas</span>'
      : '';
    const canalBadge = t.canal === 'Mayorista'
      ? '<span class="badge badge-purple">📦 Mayorista</span>'
      : '';

    let actionBtns = '';
    if (t.estado_entrega === 'Por Pesar') {
      actionBtns = `
        <button type="button" class="btn btn-sm btn-primary" onclick="openWeighTicketModal('${t.id_ticket}')">⚖️ Pesar Kilos</button>
        <button type="button" class="btn-icon" onclick="openEditTicketModal('${t.id_ticket}')" title="Editar cortes / fecha">✏️</button>
        <button type="button" class="btn-icon danger" onclick="deleteTicket('${t.id_ticket}')" title="Eliminar">🗑️</button>
      `;
    } else if (t.estado_entrega === 'Pesado') {
      actionBtns = `
        <button type="button" class="btn btn-sm btn-whatsapp" onclick="enviarTicketWhatsApp('${t.id_ticket}')">📲 Enviar Ticket WA</button>
        <button type="button" class="btn btn-sm btn-primary" onclick="openCobroModal('${t.id_ticket}')">✅ Entregar y Cobrar</button>
        <button type="button" class="btn-icon" onclick="openWeighTicketModal('${t.id_ticket}')" title="Re-pesar kilos">⚖️</button>
        <button type="button" class="btn-icon" onclick="verTicketHistorico('${t.id_ticket}')" title="Ver Ticket">📄</button>
        <button type="button" class="btn-icon" onclick="openEditTicketModal('${t.id_ticket}')" title="Editar">✏️</button>
        <button type="button" class="btn-icon danger" onclick="deleteTicket('${t.id_ticket}')" title="Eliminar">🗑️</button>
      `;
    } else {
      const cobrarBtn = (Number(t.saldo_cliente) || 0) > 0
        ? `<button type="button" class="btn btn-sm btn-primary" onclick="openCobroModal('${t.id_ticket}')">💵 Registrar Pago</button>`
        : '';
      actionBtns = `
        ${cobrarBtn}
        <button type="button" class="btn-icon" onclick="verTicketHistorico('${t.id_ticket}')" title="Ver / Imprimir Ticket">📄</button>
        <button type="button" class="btn-icon" onclick="enviarTicketWhatsApp('${t.id_ticket}')" title="Enviar por WhatsApp">📲</button>
        <button type="button" class="btn-icon" onclick="openEditTicketModal('${t.id_ticket}')" title="Editar Ticket">✏️</button>
        <button type="button" class="btn-icon danger" onclick="deleteTicket('${t.id_ticket}')" title="Eliminar Ticket">🗑️</button>
      `;
    }

    card.innerHTML = `
      <div class="ticket-card-top">
        <div>
          <div style="font-weight: 800; font-size: 1rem; color: #fff;">
            ${t.cliente} <span style="font-size: 0.75rem; color: var(--accent-blue); font-weight: 600;">#${t.id_ticket}</span>
          </div>
          <div style="font-size: 0.78rem; color: var(--text-muted); margin-top: 2px;">
            📅 ${t.estado_entrega === 'Por Pesar' ? 'Entrega: ' : ''}${formatDateAR(t.fecha_entrega || t.fecha)} • ⚖️ ${t.kg_vendidos} Kg ${t.medio_pago && t.estado_entrega === 'Entregado' ? '• ' + t.medio_pago : ''}
          </div>
          <div style="font-size: 0.84rem; color: var(--text-main); margin-top: 6px;">
            🥩 ${t.detalle_cortes}
          </div>
          ${t.observaciones ? `<div style="font-size: 0.75rem; color: var(--accent-amber); margin-top: 3px;">📌 ${t.observaciones}</div>` : ''}
        </div>
        <div style="text-align: right; display: flex; flex-direction: column; align-items: flex-end; gap: 4px;">
          <strong style="color: var(--accent-green); font-size: 1.15rem;">${formatMoney(t.total_ticket)}</strong>
          <div style="display: flex; gap: 4px; flex-wrap: wrap; justify-content: flex-end;">
            ${canalBadge}
            ${entregaBadge}
            ${pagoBadge}
            ${retiroBadge}
          </div>
        </div>
      </div>
      <div class="ticket-card-actions">
        ${actionBtns}
      </div>
    `;
    container.appendChild(card);
  });
}

function updateRetiroLucasTotalBtn() {
  const btn = document.getElementById('btnConfirmarRetiroLucas');
  if (!btn) return;
  let sum = 0;
  let count = 0;
  document.querySelectorAll('.retiro-checkbox:checked').forEach(cb => {
    sum += Number(cb.getAttribute('data-costo')) || 0;
    count++;
  });
  btn.textContent = `📦 Confirmar Retiro a Lucas (${formatMoney(sum)})`;
  btn.disabled = count === 0;
}

function handleConfirmarRetiroLucas() {
  const selectedIds = Array.from(document.querySelectorAll('.retiro-checkbox:checked')).map(cb => cb.value);
  if (selectedIds.length === 0) {
    alert('Seleccioná al menos un ticket para confirmar el retiro a Lucas.');
    return;
  }

  const tickets = AppState.ventas.filter(t => selectedIds.includes(String(t.id_ticket)));
  const totalCosto = roundMoney(tickets.reduce((a, b) => a + (Number(b.costo_total) || 0), 0));
  const totalKg = roundKilos(tickets.reduce((a, b) => a + (Number(b.kg_vendidos) || 0), 0));
  const clientesNombres = [...new Set(tickets.map(t => t.cliente))].join(', ');
  const hoy = new Date().toISOString().split('T')[0];

  if (!confirm(`¿Confirmar el retiro de mercadería de ${tickets.length} tickets (${totalKg} Kg)?\n\nSe sumará 1 movimiento a la cuenta de Lucas por Costo: ${formatMoney(totalCosto)}.`)) {
    return;
  }

  const mov = {
    id: 'RET-' + Date.now().toString().slice(-6),
    fecha: hoy,
    concepto: `Retiro mercadería (${tickets.length} tickets · ${totalKg} Kg)`,
    medio_pago: 'Mercadería',
    pago_a_proveedor: 0,
    costo_carne: totalCosto,
    saldo: 0,
    notas: `Clientes: ${clientesNombres}`
  };

  AppState.proveedor.push(mov);
  recalculateProveedorBalances();

  tickets.forEach(t => { t.retirado_lucas = true; });

  saveLocalData();
  renderTickets();
  renderProveedor();
  syncProveedorConSheets();
  syncVentasConSheets();

  alert(`✅ Retiro confirmado: se sumaron ${formatMoney(totalCosto)} a la cuenta de Lucas.`);
}

function handleCopiarPedidoLucas() {
  const activeDateFilter = document.getElementById('filterTicketDate')?.value || 'all';
  const paraPedir = AppState.ventas.filter(t =>
    t.estado_entrega === 'Por Pesar' &&
    (activeDateFilter === 'all' || (t.fecha_entrega || t.fecha) === activeDateFilter)
  );

  if (paraPedir.length === 0) {
    alert('No hay tickets "Por Pesar" para armar el pedido a Lucas.');
    return;
  }

  const tally = {};
  let totalKg = 0;
  paraPedir.forEach(t => {
    (t.items || []).forEach(it => {
      if (!it.corte) return;
      tally[it.corte] = roundKilos((tally[it.corte] || 0) + (Number(it.kg_vendidos) || 0));
      totalKg = roundKilos(totalKg + (Number(it.kg_vendidos) || 0));
    });
  });

  const fechaLabel = activeDateFilter === 'all' ? 'Todos los pendientes' : formatDateAR(activeDateFilter);
  let msg = `🥩 *PEDIDO PARA LUCAS — CARNES PREMIUM*\n📅 *Para:* ${fechaLabel}\n----------------------------------------\n`;
  for (const [corte, kg] of Object.entries(tally)) {
    msg += `• ${corte}: *${kg.toFixed(2)} Kg*\n`;
  }
  msg += `----------------------------------------\n*TOTAL ESTIMADO: ${totalKg.toFixed(2)} Kg*`;

  navigator.clipboard.writeText(msg).then(() => {
    alert('¡Pedido copiado al portapapeles! Ya podés pegarlo en el WhatsApp de Lucas.');
  }).catch(() => {
    window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, '_blank');
  });
}

// ====================================================================
// 6. MODAL TICKET BUILDER (CREAR / PESAR KILOS / EDITAR CORTES)
// ====================================================================
window.setTicketBuilderCanal = function(canal = 'Minorista', recalculateExisting = false) {
  const cleanCanal = canal === 'Mayorista' ? 'Mayorista' : 'Minorista';
  const input = document.getElementById('tbCanal');
  if (input) input.value = cleanCanal;

  const btnMin = document.getElementById('btnTbCanalMinorista');
  const btnMay = document.getElementById('btnTbCanalMayorista');
  if (btnMin) btnMin.classList.toggle('active', cleanCanal === 'Minorista');
  if (btnMay) btnMay.classList.toggle('active', cleanCanal === 'Mayorista');

  populateProductSelects(cleanCanal);

  if (recalculateExisting && AppState.builderItems.length > 0) {
    AppState.builderItems.forEach(it => {
      const prod = AppState.productos.find(p => p.corte === it.corte);
      if (prod) {
        it.precio_x_kg = getProductPriceByCanal(prod, cleanCanal);
      }
    });
    renderTicketBuilderItems();
  } else {
    updateTicketBuilderTotals();
  }
};

window.openNewTicketModal = function(preClientName = '') {
  const hoy = new Date().toISOString().split('T')[0];
  const matchedClient = preClientName
    ? AppState.clientes.find(c => c.nombre && c.nombre.toLowerCase() === preClientName.trim().toLowerCase())
    : null;
  const initCanal = matchedClient && matchedClient.tipo === 'Mayorista' ? 'Mayorista' : 'Minorista';

  document.getElementById('tbModalTitle').textContent = '➕ Nuevo Ticket / Pedido';
  document.getElementById('tbModalSub').textContent = 'Cargá los cortes pedidos o pesados en un solo lugar';
  document.getElementById('tbEditId').value = '';
  document.getElementById('tbFecha').value = hoy;
  document.getElementById('tbFechaEntrega').value = hoy;
  document.getElementById('tbEstadoEntrega').value = 'Por Pesar';
  document.getElementById('tbCliente').value = preClientName || '';
  document.getElementById('tbDescuento').value = 0;
  document.getElementById('tbObservaciones').value = '';
  document.getElementById('btnTbSaveAndWeigh').style.display = 'none';

  AppState.builderItems = [];
  setTicketBuilderCanal(initCanal, false);
  renderTicketBuilderItems();
  updateTicketBuilderClientAlert();
  document.getElementById('ticketBuilderModal').classList.add('active');
};

window.openWeighTicketModal = function(ticketId) {
  openTicketEditor(ticketId, true);
};

window.openEditTicketModal = function(ticketId) {
  openTicketEditor(ticketId, false);
};

function openTicketEditor(ticketId, isWeighMode) {
  const t = AppState.ventas.find(x => String(x.id_ticket) === String(ticketId));
  if (!t) return;

  const ticketCanal = t.canal === 'Mayorista' ? 'Mayorista' : 'Minorista';
  document.getElementById('tbEditId').value = t.id_ticket;
  document.getElementById('tbModalTitle').textContent = isWeighMode ? '⚖️ Cargar Pesos Reales de Balanza' : '✏️ Editar Ticket';
  document.getElementById('tbModalSub').textContent = `#${t.id_ticket} — ${t.cliente}`;
  document.getElementById('tbFecha').value = t.fecha;
  document.getElementById('tbFechaEntrega').value = t.fecha_entrega || t.fecha;
  document.getElementById('tbEstadoEntrega').value = isWeighMode ? 'Pesado' : t.estado_entrega;
  document.getElementById('tbCliente').value = t.cliente;
  document.getElementById('tbDescuento').value = t.descuento_ticket || 0;
  document.getElementById('tbObservaciones').value = t.observaciones || '';

  const btnWeigh = document.getElementById('btnTbSaveAndWeigh');
  btnWeigh.style.display = isWeighMode ? 'none' : (t.estado_entrega === 'Por Pesar' ? 'inline-flex' : 'none');

  AppState.builderItems = (t.items || []).map(it => ({
    corte: it.corte,
    kg_vendidos: Number(it.kg_vendidos) || 0,
    costo_x_kg: Number(it.costo_x_kg) || 0,
    precio_x_kg: Number(it.precio_x_kg) || 0
  }));

  setTicketBuilderCanal(ticketCanal, false);
  renderTicketBuilderItems();
  updateTicketBuilderClientAlert();
  document.getElementById('ticketBuilderModal').classList.add('active');
}

function updateTicketBuilderClientAlert() {
  const name = (document.getElementById('tbCliente').value || '').trim().toLowerCase();
  const match = AppState.clientes.find(c => c.nombre && c.nombre.toLowerCase() === name);
  const info = document.getElementById('tbClienteInfo');
  const box = document.getElementById('tbWalletAlertBox');
  const text = document.getElementById('tbWalletAlertText');
  const isNewTicket = !document.getElementById('tbEditId').value;

  if (match) {
    info.style.display = 'block';
    const tipoTxt = match.tipo === 'Mayorista' ? '📦 Mayorista' : '🛍️ Minorista';
    info.textContent = `${tipoTxt} • 📞 ${match.telefono || 'Sin tel.'} | 📍 ${match.domicilio || 'Sin dirección'}`;

    // Si es un ticket nuevo y el cliente está marcado como Mayorista, pasar automáticamente a Lista Mayorista
    if (isNewTicket && match.tipo === 'Mayorista' && document.getElementById('tbCanal')?.value !== 'Mayorista') {
      setTicketBuilderCanal('Mayorista', true);
    }

    if (match.saldo > 0) {
      box.style.display = 'flex';
      box.style.borderColor = 'rgba(244, 63, 94, 0.4)';
      box.style.background = 'rgba(244, 63, 94, 0.15)';
      text.innerHTML = `🔴 <strong>${match.nombre}</strong> adeuda <strong>${formatMoney(match.saldo)}</strong> de tickets anteriores.`;
    } else if (match.saldo < 0) {
      box.style.display = 'flex';
      box.style.borderColor = 'rgba(16, 185, 129, 0.4)';
      box.style.background = 'rgba(16, 185, 129, 0.15)';
      text.innerHTML = `🟢 <strong>${match.nombre}</strong> tiene <strong>${formatMoney(Math.abs(match.saldo))}</strong> a favor en su billetera.`;
    } else {
      box.style.display = 'none';
    }
  } else {
    info.style.display = 'none';
    box.style.display = 'none';
  }
}

function updateTbOfferHint() {
  const corte = document.getElementById('tbAddCorte').value;
  const badge = document.getElementById('tbActiveOfferBadge');
  if (!badge) return;
  const offer = AppState.ofertas.find(o => o.activa && o.corte === corte);
  if (offer) {
    badge.style.display = 'block';
    badge.innerHTML = `🔥 Oferta activa: <strong>${offer.nombre}</strong> (${formatMoney(offer.valor)}/Kg)`;
  } else {
    badge.style.display = 'none';
  }
}

function handleTbAddCorte() {
  const corte = document.getElementById('tbAddCorte').value;
  const kg = parseFloat(document.getElementById('tbAddKilos').value) || 0;
  if (!corte || kg <= 0) {
    alert('Elegí un corte e ingresá los kilos (ej: 1.5).');
    return;
  }

  const canal = document.getElementById('tbCanal')?.value || 'Minorista';
  const prod = AppState.productos.find(p => p.corte === corte) || { costo_kg: 0, precio_kg: 0, precio_mayorista: 0 };
  const offer = AppState.ofertas.find(o => o.activa && o.corte === corte);
  let precio = getProductPriceByCanal(prod, canal);
  if (canal === 'Minorista' && offer) {
    precio = Number(offer.valor);
  }

  AppState.builderItems.push({
    corte,
    kg_vendidos: roundKilos(kg),
    costo_x_kg: Number(prod.costo_kg) || 0,
    precio_x_kg: precio || 0
  });

  document.getElementById('tbAddCorte').value = '';
  document.getElementById('tbAddKilos').value = '';
  document.getElementById('tbActiveOfferBadge').style.display = 'none';
  renderTicketBuilderItems();
}

function renderTicketBuilderItems() {
  const container = document.getElementById('tbItemsList');
  document.getElementById('tbItemsCount').textContent = AppState.builderItems.length;
  container.innerHTML = '';

  if (AppState.builderItems.length === 0) {
    container.innerHTML = '<div style="text-align: center; color: var(--text-muted); font-size: 0.82rem; padding: 10px; border: 1px dashed var(--border-color); border-radius: var(--radius-sm);">Agregá uno o más cortes abajo para armar este ticket.</div>';
    updateTicketBuilderTotals();
    return;
  }

  AppState.builderItems.forEach((it, idx) => {
    const row = document.createElement('div');
    row.className = 'weigh-item-row';
    row.innerHTML = `
      <div>
        <label class="form-label" style="font-size: 0.72rem; margin-bottom: 2px;">Corte</label>
        <div style="font-weight: 700; font-size: 0.9rem; color: #fff; padding: 8px 0;">🥩 ${it.corte}</div>
      </div>
      <div>
        <label class="form-label" style="font-size: 0.72rem; margin-bottom: 2px;">Kilos (Kg)</label>
        <input type="number" class="form-control tb-item-kg" data-idx="${idx}" value="${it.kg_vendidos}" step="0.001" min="0.01" style="padding: 8px; font-size: 0.9rem;">
      </div>
      <div>
        <label class="form-label" style="font-size: 0.72rem; margin-bottom: 2px;">Precio ($/Kg)</label>
        <input type="number" class="form-control tb-item-precio" data-idx="${idx}" value="${it.precio_x_kg}" step="any" style="padding: 8px; font-size: 0.9rem;">
      </div>
      <button type="button" class="btn-remove-item" onclick="removeBuilderItem(${idx})" title="Quitar corte" style="padding-bottom: 8px;">✕</button>
    `;
    container.appendChild(row);
  });

  container.querySelectorAll('.tb-item-kg').forEach(inp => {
    inp.addEventListener('input', (e) => {
      const idx = parseInt(e.target.getAttribute('data-idx'), 10);
      AppState.builderItems[idx].kg_vendidos = parseFloat(e.target.value) || 0;
      updateTicketBuilderTotals();
    });
  });

  container.querySelectorAll('.tb-item-precio').forEach(inp => {
    inp.addEventListener('input', (e) => {
      const idx = parseInt(e.target.getAttribute('data-idx'), 10);
      AppState.builderItems[idx].precio_x_kg = parseFloat(e.target.value) || 0;
      updateTicketBuilderTotals();
    });
  });

  updateTicketBuilderTotals();
}

window.removeBuilderItem = function(idx) {
  AppState.builderItems.splice(idx, 1);
  renderTicketBuilderItems();
};

function updateTicketBuilderTotals() {
  let kg = 0, costo = 0, sub = 0;
  AppState.builderItems.forEach(it => {
    const k = Number(it.kg_vendidos) || 0;
    kg += k;
    costo += k * (Number(it.costo_x_kg) || 0);
    sub += k * (Number(it.precio_x_kg) || 0);
  });
  const desc = parseFloat(document.getElementById('tbDescuento').value) || 0;
  const total = Math.max(0, sub - desc);
  const fecha = document.getElementById('tbFecha').value || '';
  let gan = total - costo;
  if (fecha && fecha <= '2026-06-22') gan = gan * 0.5;

  document.getElementById('tbLiveKilos').textContent = `${roundKilos(kg).toFixed(2)} Kg`;
  document.getElementById('tbLiveCosto').textContent = formatMoney(roundMoney(costo));
  document.getElementById('tbLiveTotal').textContent = formatMoney(roundMoney(total));
  document.getElementById('tbLiveGanancia').textContent = formatMoney(roundMoney(gan));

  // Aviso de canal y sugerencia automática por volumen (>= 10 Kg)
  const canal = document.getElementById('tbCanal')?.value || 'Minorista';
  const hint = document.getElementById('tbCanalHint');
  if (hint) {
    if (canal === 'Mayorista') {
      hint.style.display = 'block';
      hint.style.background = 'rgba(139, 92, 246, 0.15)';
      hint.style.border = '1px solid rgba(139, 92, 246, 0.35)';
      hint.style.color = '#ddd6fe';
      hint.innerHTML = '📦 Usando <strong>Lista Mayorista</strong> (si un corte no tiene precio mayorista cargado, toma el minorista).';
    } else if (kg >= 10) {
      hint.style.display = 'flex';
      hint.style.justifyContent = 'space-between';
      hint.style.alignItems = 'center';
      hint.style.gap = '8px';
      hint.style.background = 'rgba(59, 130, 246, 0.15)';
      hint.style.border = '1px solid rgba(59, 130, 246, 0.35)';
      hint.style.color = '#bfdbfe';
      hint.innerHTML = '<span>💡 Lleva 10+ Kg: ¿querés aplicar Lista Mayorista?</span><button type="button" class="btn btn-sm btn-secondary" style="padding: 3px 8px; font-size: 0.75rem;" onclick="setTicketBuilderCanal(\'Mayorista\', true)">Pasar a Mayorista</button>';
    } else {
      hint.style.display = 'none';
    }
  }
}

function saveTicketBuilder(forcedEstado = null) {
  const editId = document.getElementById('tbEditId').value;
  const canal = document.getElementById('tbCanal')?.value || 'Minorista';
  const fecha = document.getElementById('tbFecha').value;
  const fechaEntrega = document.getElementById('tbFechaEntrega').value || fecha;
  const cliente = document.getElementById('tbCliente').value.trim();
  const estadoEntrega = forcedEstado || document.getElementById('tbEstadoEntrega').value;
  const descuento = parseFloat(document.getElementById('tbDescuento').value) || 0;
  const obs = document.getElementById('tbObservaciones').value.trim();

  if (!cliente) {
    alert('Ingresá el nombre del cliente.');
    return;
  }

  // Si el usuario seleccionó un corte arriba en "Agregar Corte" y olvidó tocar ➕ Agregar, agregarlo automáticamente
  const pendingCorte = document.getElementById('tbAddCorte').value;
  const pendingKg = parseFloat(document.getElementById('tbAddKilos').value) || 0;
  if (pendingCorte && pendingKg > 0) {
    handleTbAddCorte();
  }

  if (AppState.builderItems.length === 0) {
    alert('Agregá al menos un corte al ticket antes de guardar.');
    return;
  }

  const isLegacySplit = fecha <= '2026-06-22';
  const subtotalRaw = AppState.builderItems.reduce((a, it) => a + (it.kg_vendidos * it.precio_x_kg), 0);

  const items = AppState.builderItems.map(it => {
    const kg = roundKilos(it.kg_vendidos);
    const costoTotal = roundMoney(kg * it.costo_x_kg);
    const sub = roundMoney(kg * it.precio_x_kg);
    const itemDesc = subtotalRaw > 0 ? (sub / subtotalRaw) * descuento : 0;
    const neto = sub - itemDesc - costoTotal;
    return {
      corte: it.corte,
      kg_vendidos: kg,
      costo_x_kg: roundMoney(it.costo_x_kg),
      costo_total: costoTotal,
      precio_x_kg: roundMoney(it.precio_x_kg),
      subtotal: sub,
      ganancia_neta: roundMoney(isLegacySplit ? neto * 0.5 : neto)
    };
  });

  const existing = editId ? AppState.ventas.find(x => String(x.id_ticket) === String(editId)) : null;
  const idTicket = existing ? existing.id_ticket : ('TCK-' + Date.now().toString().slice(-6));
  const totalTicket = roundMoney(Math.max(0, subtotalRaw - descuento));
  const montoRecibido = existing ? roundMoney(existing.monto_recibido || 0) : 0;
  const saldoCliente = roundMoney(totalTicket - montoRecibido);

  const ticketObj = normalizeSingleTicket({
    ...(existing || {}),
    id: idTicket,
    id_ticket: idTicket,
    fecha,
    fecha_entrega: fechaEntrega,
    mes: getMesNombre(fecha),
    cliente,
    canal,
    items,
    subtotal_venta: roundMoney(subtotalRaw),
    descuento_ticket: roundMoney(descuento),
    total_ticket: totalTicket,
    total_venta: totalTicket,
    ganancia_neta: roundMoney(items.reduce((a, b) => a + b.ganancia_neta, 0)),
    etapa_margen: isLegacySplit ? '50% Compartida' : '100% Directa',
    estado_entrega: estadoEntrega,
    retirado_lucas: existing ? existing.retirado_lucas : false,
    pago_directo_lucas: existing ? existing.pago_directo_lucas : false,
    medio_pago: existing ? existing.medio_pago : 'MercadoPago',
    monto_recibido: montoRecibido,
    saldo_cliente: saldoCliente,
    observaciones: obs
  });

  if (existing) {
    const idx = AppState.ventas.findIndex(x => String(x.id_ticket) === String(editId));
    AppState.ventas[idx] = ticketObj;
  } else {
    AppState.ventas.unshift(ticketObj);
  }

  // Cambiar a la pestaña de etapa correspondiente para que el usuario vea inmediatamente su ticket actualizado
  if (estadoEntrega === 'Por Pesar') AppState.activeStage = 'por_pesar';
  else if (estadoEntrega === 'Pesado') AppState.activeStage = 'pesados';
  document.querySelectorAll('.stage-pill').forEach(p => {
    p.classList.toggle('active', p.getAttribute('data-stage') === AppState.activeStage);
  });

  AppState.lastSavedTicket = ticketObj;
  calculateClientBalances();
  saveLocalData();
  populatePeriodFilters(false);
  renderTickets();
  renderDashboard();
  renderCharts();
  renderClientes();
  syncVentasConSheets();

  document.getElementById('ticketBuilderModal').classList.remove('active');
}

window.deleteTicket = function(ticketId) {
  const t = AppState.ventas.find(x => String(x.id_ticket) === String(ticketId));
  if (!t) return;
  if (!confirm(`¿Eliminar el ticket #${t.id_ticket} de ${t.cliente} (${t.detalle_cortes})?`)) return;

  AppState.ventas = AppState.ventas.filter(x => String(x.id_ticket) !== String(ticketId));
  calculateClientBalances();
  saveLocalData();
  populatePeriodFilters(false);
  renderTickets();
  renderDashboard();
  renderCharts();
  renderClientes();
  syncVentasConSheets();
};

// ====================================================================
// 7. MODAL COBRO / ENTREGA + PAGO DIRECTO A LUCAS (OPCIÓN A)
// ====================================================================
window.openCobroModal = function(ticketId) {
  const t = AppState.ventas.find(x => String(x.id_ticket) === String(ticketId));
  if (!t) return;

  document.getElementById('cobroTicketId').value = t.id_ticket;
  document.getElementById('cobroModalTitle').textContent = t.estado_entrega === 'Entregado' ? '💵 Registrar Pago / Saldar Deuda' : '✅ Entregar y Cobrar Ticket';
  document.getElementById('cobroModalSub').textContent = `#${t.id_ticket} — ${t.cliente}`;
  document.getElementById('cobroTotalTicket').textContent = formatMoney(t.total_ticket);
  document.getElementById('cobroYaAbonado').textContent = formatMoney(t.monto_recibido);

  const pendiente = Math.max(0, roundMoney(t.total_ticket - t.monto_recibido));
  document.getElementById('cobroPendiente').textContent = formatMoney(pendiente);
  document.getElementById('cobroMedioPago').value = t.medio_pago || 'MercadoPago';
  document.getElementById('cobroMontoAhora').value = pendiente;
  document.getElementById('cobroDirectoLucas').checked = false;

  // Billetera cliente (crédito a favor < 0)
  const cli = AppState.clientes.find(c => c.nombre && c.nombre.toLowerCase() === t.cliente.toLowerCase());
  const creditBox = document.getElementById('cobroWalletCreditBox');
  if (cli && cli.saldo < 0) {
    creditBox.style.display = 'flex';
    document.getElementById('cobroWalletCreditText').innerHTML = `🟢 Tiene <strong>${formatMoney(Math.abs(cli.saldo))}</strong> a favor en su billetera.`;
  } else {
    creditBox.style.display = 'none';
  }

  toggleCobroMixto();
  updateCobroPreview();
  document.getElementById('cobroModal').classList.add('active');
};

function aplicarCreditoEnCobro() {
  const t = AppState.ventas.find(x => x.id_ticket === document.getElementById('cobroTicketId').value);
  if (!t) return;
  const cli = AppState.clientes.find(c => c.nombre && c.nombre.toLowerCase() === t.cliente.toLowerCase());
  if (!cli || cli.saldo >= 0) return;

  const pend = Math.max(0, roundMoney(t.total_ticket - t.monto_recibido));
  const neto = Math.max(0, roundMoney(pend - Math.abs(cli.saldo)));
  document.getElementById('cobroMontoAhora').value = neto;
  updateCobroPreview();
}

function toggleCobroMixto() {
  const isMixto = document.getElementById('cobroMedioPago').value === 'Mixto';
  document.getElementById('cobroMixedBox').style.display = isMixto ? 'block' : 'none';
  document.getElementById('cobroSingleGroup').style.display = isMixto ? 'none' : 'block';
  updateCobroPreview();
}

function getCobroMontoAhora() {
  const medio = document.getElementById('cobroMedioPago').value;
  if (medio === 'Mixto') {
    const ef = parseFloat(document.getElementById('cobroPagoEfectivo').value) || 0;
    const dg = parseFloat(document.getElementById('cobroPagoDigital').value) || 0;
    return roundMoney(ef + dg);
  }
  return roundMoney(parseFloat(document.getElementById('cobroMontoAhora').value) || 0);
}

function updateCobroPreview() {
  const t = AppState.ventas.find(x => x.id_ticket === document.getElementById('cobroTicketId').value);
  if (!t) return;
  const ahora = getCobroMontoAhora();
  const nuevoTotalRecibido = roundMoney((Number(t.monto_recibido) || 0) + ahora);
  const nuevoSaldo = roundMoney(t.total_ticket - nuevoTotalRecibido);
  const prev = document.getElementById('cobroSaldoPreview');

  if (nuevoSaldo === 0) {
    prev.innerHTML = '<span style="color: var(--accent-green);">✅ Con este pago el ticket queda al día ($0).</span>';
  } else if (nuevoSaldo > 0) {
    prev.innerHTML = `<span style="color: var(--accent-rose);">🔴 Quedará debiendo: ${formatMoney(nuevoSaldo)}</span>`;
  } else {
    prev.innerHTML = `<span style="color: var(--accent-green);">🟢 Quedará saldo a favor del cliente: +${formatMoney(Math.abs(nuevoSaldo))}</span>`;
  }
}

function saveCobroModal(sendWaAfter = false) {
  const ticketId = document.getElementById('cobroTicketId').value;
  const t = AppState.ventas.find(x => String(x.id_ticket) === String(ticketId));
  if (!t) return;

  const medio = document.getElementById('cobroMedioPago').value;
  const ahora = getCobroMontoAhora();
  const directoLucas = document.getElementById('cobroDirectoLucas').checked;

  let addEf = 0, addDg = 0;
  if (medio === 'Mixto') {
    addEf = roundMoney(parseFloat(document.getElementById('cobroPagoEfectivo').value) || 0);
    addDg = roundMoney(parseFloat(document.getElementById('cobroPagoDigital').value) || 0);
  } else if (medio === 'Efectivo') {
    addEf = ahora;
  } else {
    addDg = ahora;
  }

  t.estado_entrega = 'Entregado';
  t.medio_pago = medio;
  t.cobro_efectivo = roundMoney((t.cobro_efectivo || 0) + addEf);
  t.cobro_digital = roundMoney((t.cobro_digital || 0) + addDg);
  t.monto_recibido = roundMoney((t.monto_recibido || 0) + ahora);
  t.saldo_cliente = roundMoney(t.total_ticket - t.monto_recibido);
  t.estado_pago = t.saldo_cliente === 0 ? 'Pagó' : (t.saldo_cliente < 0 ? 'A favor' : 'Saldo Pendiente');

  // Opción A: Si el cliente pagó directo a Lucas, descontar de la deuda con Lucas automáticamente
  if (directoLucas && ahora > 0) {
    t.pago_directo_lucas = true;
    const hoy = new Date().toISOString().split('T')[0];
    AppState.proveedor.push({
      id: 'PDL-' + Date.now().toString().slice(-6),
      fecha: hoy,
      concepto: `Pago directo cliente: ${t.cliente} (#${t.id_ticket})`,
      medio_pago: medio,
      pago_a_proveedor: ahora,
      costo_carne: 0,
      saldo: 0,
      notas: `Descuento automático por pago directo a Lucas`
    });
    recalculateProveedorBalances();
    syncProveedorConSheets();
  }

  AppState.lastSavedTicket = t;
  calculateClientBalances();
  saveLocalData();
  populatePeriodFilters(false);
  renderTickets();
  renderProveedor();
  renderDashboard();
  renderCharts();
  renderClientes();
  syncVentasConSheets();

  document.getElementById('cobroModal').classList.remove('active');

  if (sendWaAfter) {
    enviarTicketWhatsApp(t.id_ticket);
  }
}

// ====================================================================
// 8. TICKET DIGITAL & WHATSAPP (ANTES Y DESPUÉS DE ENTREGAR)
// ====================================================================
window.verTicketHistorico = function(idTicket) {
  const t = AppState.ventas.find(v => String(v.id_ticket) === String(idTicket));
  if (!t) return;
  AppState.lastSavedTicket = t;
  renderTicketModal(t);
  document.getElementById('ticketModal').classList.add('active');
};

function renderTicketModal(t) {
  document.getElementById('ticketFecha').textContent = `${formatDateAR(t.fecha_entrega || t.fecha)} — #${t.id_ticket}`;

  const itemsHtml = (t.items || []).map(it => `
    <div class="ticket-row" style="margin-top: 4px;">
      <span>${it.kg_vendidos} Kg x ${formatMoney(it.precio_x_kg)}</span>
      <strong>${formatMoney(it.subtotal)}</strong>
    </div>
    <div style="font-size: 0.78rem; color: #555; margin-bottom: 4px;">${it.corte}</div>
  `).join('');

  const esPrevio = t.estado_entrega !== 'Entregado';
  const saldoHtml = esPrevio
    ? `<div class="ticket-row"><span>ESTADO:</span> <strong>Listo para Entregar</strong></div>`
    : `<div class="ticket-row"><span>ABONADO:</span> <span>${formatMoney(t.monto_recibido)}</span></div>
       <div class="ticket-row"><span>SALDO:</span> <span>${t.saldo_cliente === 0 ? '$ 0 (Al día)' : (t.saldo_cliente > 0 ? `Debe ${formatMoney(t.saldo_cliente)}` : `+${formatMoney(Math.abs(t.saldo_cliente))} a favor`)}</span></div>`;

  document.getElementById('ticketBody').innerHTML = `
    <div class="ticket-row"><span>CLIENTE:</span> <strong>${t.cliente}</strong></div>
    ${t.estado_entrega === 'Entregado' ? `<div class="ticket-row"><span>MEDIO PAGO:</span> <span>${t.medio_pago}</span></div>` : ''}
    <div style="border-top: 1px dashed #ccc; margin: 8px 0;"></div>
    ${itemsHtml}
    <div style="border-top: 1px dashed #ccc; margin: 8px 0;"></div>
    <div class="ticket-row"><span>SUBTOTAL:</span> <span>${formatMoney(t.subtotal_venta || t.total_ticket)}</span></div>
    ${t.descuento_ticket > 0 ? `<div class="ticket-row" style="color: #b91c1c;"><span>DESCUENTO:</span> <span>-${formatMoney(t.descuento_ticket)}</span></div>` : ''}
    <div class="ticket-total ticket-row">
      <span>${esPrevio ? 'TOTAL A ABONAR:' : 'TOTAL:'}</span>
      <span>${formatMoney(t.total_ticket)}</span>
    </div>
    ${saldoHtml}
  `;
}

window.enviarTicketWhatsApp = function(idTicket) {
  const t = AppState.ventas.find(v => String(v.id_ticket) === String(idTicket));
  if (!t) return;

  const cliente = AppState.clientes.find(cl => cl.nombre && cl.nombre.toLowerCase() === t.cliente.toLowerCase());
  const tel = cliente ? (cliente.telefono_whatsapp || (cliente.telefono || '').replace(/\D/g, '')) : '';

  const detalleItems = (t.items || []).map(it =>
    `  • ${it.kg_vendidos} Kg de ${it.corte} (${formatMoney(it.precio_x_kg)}/Kg) → *${formatMoney(it.subtotal)}*`
  ).join('\n');

  let descTxt = '';
  if (t.descuento_ticket > 0) {
    descTxt = `\n🏷️ *Descuento:* -${formatMoney(t.descuento_ticket)}${t.observaciones ? ` (${t.observaciones})` : ''}`;
  }

  let cierreTxt = '';
  if (t.estado_entrega !== 'Entregado') {
    cierreTxt = `💰 *TOTAL A ABONAR:* ${formatMoney(t.total_ticket)}\n📦 *Estado:* Pesado y listo para entregar`;
  } else {
    let saldoTxt = '✅ *Saldo:* Al día ($0)';
    if (t.saldo_cliente > 0) saldoTxt = `⚠️ *Saldo pendiente:* Debe ${formatMoney(t.saldo_cliente)}`;
    if (t.saldo_cliente < 0) saldoTxt = `🟢 *Saldo a tu favor:* +${formatMoney(Math.abs(t.saldo_cliente))}`;
    cierreTxt = `💰 *TOTAL:* ${formatMoney(t.total_ticket)}\n💳 *Medio de Pago:* ${t.medio_pago}\n💵 *Monto Abonado:* ${formatMoney(t.monto_recibido)}\n${saldoTxt}`;
  }

  const mensaje =
`🥩 *CARNES PREMIUM*
----------------------------------------
👤 *Cliente:* ${t.cliente}
📅 *Fecha:* ${formatDateAR(t.fecha_entrega || t.fecha)}
🧾 *Ticket:* #${t.id_ticket}
🛒 *Detalle del Pedido:*
${detalleItems}
----------------------------------------
📦 *Kilos Totales:* ${Number(t.kg_vendidos || 0).toFixed(2)} Kg
💵 *Subtotal:* ${formatMoney(t.subtotal_venta || t.total_ticket)}${descTxt}
${cierreTxt}
----------------------------------------
¡Muchas gracias por elegirnos! 🙏`;

  const encodedMsg = encodeURIComponent(mensaje);
  const waUrl = tel ? `https://wa.me/${tel}?text=${encodedMsg}` : `https://wa.me/?text=${encodedMsg}`;
  window.open(waUrl, '_blank');
};

// ====================================================================
// 9. CUENTA CORRIENTE PROVEEDOR (LUCAS)
// ====================================================================
function recalculateProveedorBalances() {
  if (!Array.isArray(AppState.proveedor)) {
    AppState.proveedor = [];
    return 0;
  }

  AppState.proveedor.forEach((m, idx) => {
    m.id = (m.id === undefined || m.id === null || m.id === '') ? String(idx + 1) : String(m.id);
    m.pago_a_proveedor = roundMoney(m.pago_a_proveedor || 0);
    m.costo_carne = roundMoney(m.costo_carne || 0);
  });

  let runningSaldo = 0;
  AppState.proveedor.forEach(m => {
    runningSaldo = roundMoney(runningSaldo + m.costo_carne - m.pago_a_proveedor);
    m.saldo = runningSaldo;
  });

  return runningSaldo;
}

function getProveedorCurrentSaldo() {
  if (!AppState.proveedor || AppState.proveedor.length === 0) return 0;
  return Number(AppState.proveedor[AppState.proveedor.length - 1].saldo) || 0;
}

function syncProveedorConSheets() {
  if (!AppState.sheetsApiUrl) return;
  updateStatusBadge('syncing');
  fetch(AppState.sheetsApiUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ action: 'sincronizar_proveedor', proveedor: AppState.proveedor })
  })
    .then(r => r.json())
    .then(() => updateStatusBadge('connected'))
    .catch(() => updateStatusBadge('offline'));
}

function handleGuardarMovimientoProveedor(e) {
  e.preventDefault();
  const fecha = document.getElementById('provFecha').value;
  const concepto = document.getElementById('provConcepto').value.trim();
  const pago = parseFloat(document.getElementById('provPago').value) || 0;
  const costo = parseFloat(document.getElementById('provCosto').value) || 0;
  const medio = document.getElementById('provMedio').value;
  const notas = (document.getElementById('provNotas')?.value || '').trim();

  AppState.proveedor.push({
    id: 'PROV-' + Date.now().toString().slice(-6),
    fecha,
    concepto,
    medio_pago: medio,
    pago_a_proveedor: roundMoney(pago),
    costo_carne: roundMoney(costo),
    saldo: 0,
    notas
  });

  recalculateProveedorBalances();
  saveLocalData();
  renderProveedor();
  syncProveedorConSheets();

  alert('Movimiento registrado en Cuenta Lucas.');
  document.getElementById('proveedorForm').reset();
  initDateDisplays();
}

function saldarCuentaProveedor() {
  const saldoActual = getProveedorCurrentSaldo();
  if (Math.abs(saldoActual) < 0.01) {
    alert('La cuenta corriente con Lucas ya está en $0 (Al día).');
    return;
  }

  const hoy = new Date().toISOString().split('T')[0];
  let pago = 0, costo = 0, concepto = '', notas = '', msg = '';

  if (saldoActual > 0) {
    pago = saldoActual;
    concepto = 'Cancelación total de deuda (Saldo a $0)';
    notas = `Pago de cancelación por ${formatMoney(saldoActual)}`;
    msg = `Actualmente debés ${formatMoney(saldoActual)} a Lucas.\n\n¿Registrar un PAGO por ${formatMoney(saldoActual)} hoy (${formatDateAR(hoy)}) para dejar la cuenta en $0?`;
  } else {
    const favor = Math.abs(saldoActual);
    costo = favor;
    concepto = 'Ajuste / Liquidación saldo a favor ($0)';
    notas = `Liquidación de saldo a favor previo de ${formatMoney(favor)}`;
    msg = `Actualmente tenés ${formatMoney(favor)} a tu favor con Lucas.\n\n¿Registrar un ajuste de ${formatMoney(favor)} hoy (${formatDateAR(hoy)}) para dejar la cuenta en $0?`;
  }

  if (!confirm(msg)) return;

  AppState.proveedor.push({
    id: 'SALDO0-' + Date.now().toString().slice(-6),
    fecha: hoy,
    concepto,
    medio_pago: 'Ajuste',
    pago_a_proveedor: roundMoney(pago),
    costo_carne: roundMoney(costo),
    saldo: 0,
    notas
  });

  recalculateProveedorBalances();
  saveLocalData();
  renderProveedor();
  syncProveedorConSheets();
  alert('✅ Cuenta corriente con Lucas saldada a $0.');
}

window.openEditProvModal = function(movId) {
  const mov = AppState.proveedor.find(m => String(m.id) === String(movId));
  if (!mov) return;

  document.getElementById('editProvId').value = mov.id;
  document.getElementById('editProvFecha').value = mov.fecha || '';
  document.getElementById('editProvConcepto').value = mov.concepto || '';
  document.getElementById('editProvPago').value = mov.pago_a_proveedor || 0;
  document.getElementById('editProvCosto').value = mov.costo_carne || 0;
  document.getElementById('editProvMedio').value = mov.medio_pago || 'MercadoPago';
  document.getElementById('editProvNotas').value = mov.notas || '';
  document.getElementById('editProvModal').classList.add('active');
};

function handleSaveEditProveedor(e) {
  e.preventDefault();
  const id = document.getElementById('editProvId').value;
  const mov = AppState.proveedor.find(m => String(m.id) === String(id));
  if (!mov) return;

  mov.fecha = document.getElementById('editProvFecha').value;
  mov.concepto = document.getElementById('editProvConcepto').value.trim();
  mov.pago_a_proveedor = roundMoney(parseFloat(document.getElementById('editProvPago').value) || 0);
  mov.costo_carne = roundMoney(parseFloat(document.getElementById('editProvCosto').value) || 0);
  mov.medio_pago = document.getElementById('editProvMedio').value;
  mov.notas = document.getElementById('editProvNotas').value.trim();

  recalculateProveedorBalances();
  saveLocalData();
  renderProveedor();
  syncProveedorConSheets();
  document.getElementById('editProvModal').classList.remove('active');
}

window.deleteMovimientoProveedor = function(movId) {
  const idx = AppState.proveedor.findIndex(m => String(m.id) === String(movId));
  if (idx === -1) return;
  const mov = AppState.proveedor[idx];
  if (!confirm(`¿Eliminar "${mov.concepto}" del ${formatDateAR(mov.fecha)}?`)) return;

  AppState.proveedor.splice(idx, 1);
  recalculateProveedorBalances();
  saveLocalData();
  renderProveedor();
  syncProveedorConSheets();
  document.getElementById('editProvModal').classList.remove('active');
};

function handleDeleteProvFromModal() {
  const id = document.getElementById('editProvId').value;
  if (id) window.deleteMovimientoProveedor(id);
}

function renderProveedor() {
  const container = document.getElementById('proveedorList');
  const saldoBadge = document.getElementById('proveedorSaldoBadge');
  const btnSaldar = document.getElementById('btnSaldarProveedor');
  const lucasAlert = document.getElementById('lucasTabRetirosAlert');
  const lucasAlertText = document.getElementById('lucasTabRetirosText');
  if (!container) return;

  const ultimoSaldo = getProveedorCurrentSaldo();
  if (saldoBadge) {
    if (ultimoSaldo > 0) {
      saldoBadge.className = 'badge badge-red';
      saldoBadge.textContent = `Saldo: ${formatMoney(ultimoSaldo)} (Deuda carne)`;
    } else if (ultimoSaldo < 0) {
      saldoBadge.className = 'badge badge-green';
      saldoBadge.textContent = `Saldo: +${formatMoney(Math.abs(ultimoSaldo))} (A favor)`;
    } else {
      saldoBadge.className = 'badge badge-green';
      saldoBadge.textContent = 'Al día ($0)';
    }
  }
  if (btnSaldar) {
    btnSaldar.style.display = Math.abs(ultimoSaldo) < 0.01 ? 'none' : 'inline-flex';
  }

  // Mostrar alerta si hay tickets pesados sin confirmar retiro
  if (lucasAlert && lucasAlertText) {
    const sinRetirar = AppState.ventas.filter(v => v.estado_entrega !== 'Por Pesar' && !v.retirado_lucas);
    if (sinRetirar.length > 0) {
      const costoPend = roundMoney(sinRetirar.reduce((a, b) => a + (Number(b.costo_total) || 0), 0));
      lucasAlert.style.display = 'flex';
      lucasAlertText.innerHTML = `📦 Tenés <strong>${sinRetirar.length} tickets pesados</strong> sin sumar a la cuenta de Lucas (<strong>${formatMoney(costoPend)}</strong>).`;
    } else {
      lucasAlert.style.display = 'none';
    }
  }

  container.innerHTML = '';
  if (AppState.proveedor.length === 0) {
    container.innerHTML = '<div style="color: var(--text-muted); padding: 12px; text-align: center;">No hay movimientos registrados con Lucas.</div>';
    return;
  }

  [...AppState.proveedor].reverse().forEach(l => {
    const item = document.createElement('div');
    item.className = 'list-item';

    const saldoColor = l.saldo > 0 ? 'var(--accent-rose)' : 'var(--accent-green)';
    const saldoText = l.saldo === 0
      ? '$ 0 (Al día)'
      : (l.saldo > 0 ? `Debe ${formatMoney(l.saldo)}` : `+${formatMoney(Math.abs(l.saldo))} a favor`);

    item.innerHTML = `
      <div class="item-main">
        <div class="item-title">${l.concepto || 'Movimiento'}</div>
        <div class="item-desc">${formatDateAR(l.fecha)} | ${l.medio_pago || 'MercadoPago'}</div>
        ${l.notas ? `<div style="font-size: 0.75rem; color: var(--text-muted);">${l.notas}</div>` : ''}
      </div>
      <div class="item-actions" style="text-align: right; flex-direction: column; align-items: flex-end; gap: 4px;">
        <div style="font-size: 0.8rem; color: var(--text-muted);">
          Costo: ${formatMoney(l.costo_carne)} | Pago: ${formatMoney(l.pago_a_proveedor)}
        </div>
        <div style="display: flex; align-items: center; gap: 6px;">
          <span style="font-weight: 700; color: ${saldoColor}; font-size: 0.85rem;">${saldoText}</span>
          <button type="button" class="btn-icon" onclick="openEditProvModal('${l.id}')" title="Editar">✏️</button>
          <button type="button" class="btn-icon danger" onclick="deleteMovimientoProveedor('${l.id}')" title="Eliminar">🗑️</button>
        </div>
      </div>
    `;
    container.appendChild(item);
  });
}

// ====================================================================
// 10. CORTES, OFERTAS & CLIENTES
// ====================================================================
function renderCortesCatalog() {
  const container = document.getElementById('cutsCatalogList');
  const countBadge = document.getElementById('cutsCountBadge');
  if (!container) return;

  if (countBadge) countBadge.textContent = `${AppState.productos.length} Cortes`;
  container.innerHTML = '';

  AppState.productos.forEach(c => {
    const item = document.createElement('div');
    item.className = 'list-item';
    const costo = Number(c.costo_kg) || 0;
    const precio = Number(c.precio_kg) || 0;
    const mayorista = Number(c.precio_mayorista) || 0;
    const mayTxt = mayorista > 0
      ? `<strong style="color: var(--accent-purple);">${formatMoney(mayorista)}/Kg</strong>`
      : `<span style="color: var(--text-muted);">Sin definir</span>`;
    item.innerHTML = `
      <div class="item-main">
        <div class="item-title" style="font-size: 1rem;">🥩 ${c.corte}</div>
        <div class="item-desc">Costo: <strong>${formatMoney(costo)}/Kg</strong> | Minorista: <strong style="color: var(--accent-green);">${formatMoney(precio)}/Kg</strong> | Mayorista: ${mayTxt}</div>
        <div style="font-size: 0.75rem; color: var(--accent-blue); margin-top: 2px;">Margen Min: +${formatMoney(precio - costo)}/Kg ${mayorista > 0 ? `• May: +${formatMoney(mayorista - costo)}/Kg` : ''} ${c.notas ? `• 📌 ${c.notas}` : ''}</div>
      </div>
      <div class="item-actions">
        <button type="button" class="btn-icon" onclick="openEditCutModal('${c.id || c.corte}')">✏️</button>
        <button type="button" class="btn-icon danger" onclick="deleteCut('${c.id || c.corte}')">🗑️</button>
      </div>
    `;
    container.appendChild(item);
  });
}

function openNewCutModal() {
  document.getElementById('cutModalTitle').textContent = 'Nuevo Corte de Carne';
  document.getElementById('editCutId').value = '';
  document.getElementById('cutName').value = '';
  document.getElementById('cutCost').value = '';
  document.getElementById('cutPrice').value = '';
  document.getElementById('cutWholesalePrice').value = '';
  document.getElementById('cutNotes').value = '';
  document.getElementById('cutModal').classList.add('active');
}

window.openEditCutModal = function(cutId) {
  const cut = AppState.productos.find(p => String(p.id) === String(cutId) || p.corte === cutId);
  if (!cut) return;
  document.getElementById('cutModalTitle').textContent = 'Editar Corte de Carne';
  document.getElementById('editCutId').value = cut.id || cut.corte;
  document.getElementById('cutName').value = cut.corte;
  document.getElementById('cutCost').value = cut.costo_kg;
  document.getElementById('cutPrice').value = cut.precio_kg;
  document.getElementById('cutWholesalePrice').value = cut.precio_mayorista || '';
  document.getElementById('cutNotes').value = cut.notas || '';
  document.getElementById('cutModal').classList.add('active');
};

function handleSaveCut(e) {
  e.preventDefault();
  const id = document.getElementById('editCutId').value;
  const name = document.getElementById('cutName').value.trim();
  const cost = parseFloat(document.getElementById('cutCost').value) || 0;
  const price = parseFloat(document.getElementById('cutPrice').value) || 0;
  const wholesalePrice = parseFloat(document.getElementById('cutWholesalePrice').value) || 0;
  const notes = document.getElementById('cutNotes').value.trim();
  if (!name || cost <= 0 || price <= 0) return alert('Completá nombre, costo y precio minorista.');

  let cutObj;
  if (id) {
    cutObj = AppState.productos.find(p => String(p.id) === String(id) || p.corte === id);
    if (cutObj) {
      cutObj.corte = name;
      cutObj.costo_kg = cost;
      cutObj.precio_kg = price;
      cutObj.precio_mayorista = wholesalePrice;
      cutObj.ganancia_kg = price - cost;
      cutObj.notas = notes;
    }
  } else {
    cutObj = { id: String(Date.now()), corte: name, costo_kg: cost, precio_kg: price, precio_mayorista: wholesalePrice, ganancia_kg: price - cost, notas };
    AppState.productos.push(cutObj);
  }

  saveLocalData();
  populateProductSelects();
  renderCortesCatalog();
  document.getElementById('cutModal').classList.remove('active');

  if (AppState.sheetsApiUrl) {
    fetch(AppState.sheetsApiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: 'guardar_corte', corte: cutObj })
    }).catch(console.error);
  }
}

window.deleteCut = function(cutId) {
  const cut = AppState.productos.find(p => String(p.id) === String(cutId) || p.corte === cutId);
  if (!cut) return;
  if (confirm(`¿Eliminar el corte "${cut.corte}"?`)) {
    AppState.productos = AppState.productos.filter(p => p !== cut);
    saveLocalData();
    populateProductSelects();
    renderCortesCatalog();
  }
};

function renderOffersList() {
  const container = document.getElementById('offersList');
  const countBadge = document.getElementById('offersCountBadge');
  if (!container) return;
  if (countBadge) countBadge.textContent = `${AppState.ofertas.length} Ofertas`;
  container.innerHTML = '';

  if (AppState.ofertas.length === 0) {
    container.innerHTML = '<div style="color: var(--text-muted); font-size: 0.85rem; padding: 12px; text-align: center;">No hay ofertas configuradas.</div>';
    return;
  }

  AppState.ofertas.forEach(o => {
    const item = document.createElement('div');
    item.className = 'list-item';
    item.innerHTML = `
      <div class="item-main">
        <div class="item-title" style="color: var(--accent-amber);">🔥 ${o.nombre} <span class="badge ${o.activa ? 'badge-green' : 'badge-yellow'}">${o.activa ? 'Activa' : 'Pausada'}</span></div>
        <div class="item-desc">🥩 Corte: <strong>${o.corte}</strong> | Promo: <strong>${formatMoney(o.valor)}/Kg</strong></div>
        ${o.descripcion ? `<div style="font-size: 0.75rem; color: var(--text-muted);">📌 ${o.descripcion}</div>` : ''}
      </div>
      <div class="item-actions">
        <button type="button" class="btn btn-sm ${o.activa ? 'btn-secondary' : 'btn-primary'}" onclick="toggleOffer('${o.id}')">${o.activa ? 'Pausar' : 'Activar'}</button>
        <button type="button" class="btn-icon" onclick="openEditOfferModal('${o.id}')">✏️</button>
        <button type="button" class="btn-icon danger" onclick="deleteOffer('${o.id}')">🗑️</button>
      </div>
    `;
    container.appendChild(item);
  });
}

function openNewOfferModal() {
  populateProductSelects();
  document.getElementById('offerModalTitle').textContent = 'Crear Oferta Especial';
  document.getElementById('editOfferId').value = '';
  document.getElementById('offerName').value = '';
  document.getElementById('offerCut').value = '';
  document.getElementById('offerValue').value = '';
  document.getElementById('offerDesc').value = '';
  document.getElementById('offerModal').classList.add('active');
}

window.openEditOfferModal = function(offerId) {
  const o = AppState.ofertas.find(x => x.id === offerId);
  if (!o) return;
  populateProductSelects();
  document.getElementById('offerModalTitle').textContent = 'Editar Oferta';
  document.getElementById('editOfferId').value = o.id;
  document.getElementById('offerName').value = o.nombre;
  document.getElementById('offerCut').value = o.corte;
  document.getElementById('offerValue').value = o.valor;
  document.getElementById('offerDesc').value = o.descripcion || '';
  document.getElementById('offerModal').classList.add('active');
};

function handleSaveOffer(e) {
  e.preventDefault();
  const id = document.getElementById('editOfferId').value;
  const name = document.getElementById('offerName').value.trim();
  const cut = document.getElementById('offerCut').value;
  const value = parseFloat(document.getElementById('offerValue').value) || 0;
  const desc = document.getElementById('offerDesc').value.trim();
  if (!name || !cut || value <= 0) return;

  if (id) {
    const o = AppState.ofertas.find(x => x.id === id);
    if (o) { o.nombre = name; o.corte = cut; o.valor = value; o.descripcion = desc; }
  } else {
    AppState.ofertas.push({ id: 'OF-' + Date.now().toString().slice(-4), nombre: name, corte: cut, valor: value, descripcion: desc, activa: true });
  }
  saveLocalData();
  renderOffersList();
  document.getElementById('offerModal').classList.remove('active');
}

window.toggleOffer = function(offerId) {
  const o = AppState.ofertas.find(x => x.id === offerId);
  if (o) { o.activa = !o.activa; saveLocalData(); renderOffersList(); }
};

window.deleteOffer = function(offerId) {
  if (confirm('¿Eliminar esta oferta?')) {
    AppState.ofertas = AppState.ofertas.filter(x => x.id !== offerId);
    saveLocalData();
    renderOffersList();
  }
};

function renderClientes(searchQuery = '') {
  const container = document.getElementById('clientesList');
  const badge = document.getElementById('clientesCountBadge');
  if (!container) return;

  const q = searchQuery.toLowerCase().trim();
  const filtered = AppState.clientes.filter(c =>
    (c.nombre && c.nombre.toLowerCase().includes(q)) ||
    (c.domicilio && c.domicilio.toLowerCase().includes(q)) ||
    (c.telefono && c.telefono.includes(q))
  );

  if (badge) badge.textContent = `${filtered.length} Clientes`;
  container.innerHTML = '';

  filtered.forEach(c => {
    const item = document.createElement('div');
    item.className = 'list-item';
    item.style.cursor = 'pointer';
    item.onclick = (e) => { if (!e.target.closest('button') && !e.target.closest('a')) abrirFichaCliente(c.nombre); };

    let saldoBadge = '<span class="badge badge-green">Al día ($0)</span>';
    if (c.saldo > 0) saldoBadge = `<span class="badge badge-red">Debe ${formatMoney(c.saldo)}</span>`;
    else if (c.saldo < 0) saldoBadge = `<span class="badge badge-green">+${formatMoney(Math.abs(c.saldo))} a favor</span>`;

    const tipoBadge = c.tipo === 'Mayorista' ? '<span class="badge badge-purple">📦 Mayorista</span>' : '';

    item.innerHTML = `
      <div class="item-main">
        <div class="item-title">${c.nombre} ${tipoBadge} ${saldoBadge}</div>
        <div class="item-desc">📞 ${c.telefono || 'Sin tel.'} | 📍 ${c.domicilio || 'Sin dirección'}</div>
      </div>
      <div class="item-actions">
        ${c.telefono_whatsapp ? `<a href="https://wa.me/${c.telefono_whatsapp}" target="_blank" class="badge badge-green" style="text-decoration: none; padding: 6px 10px;">💬 WA</a>` : ''}
        <button type="button" class="btn-icon" onclick="openEditClientModal('${c.id || c.nombre.replace(/'/g, "\\'")}')">✏️</button>
        <button type="button" class="btn-icon danger" onclick="deleteClient('${c.id || c.nombre.replace(/'/g, "\\'")}')">🗑️</button>
      </div>
    `;
    container.appendChild(item);
  });
}

function openNewClientModal() {
  document.getElementById('clientEditModalTitle').textContent = 'Nuevo Cliente';
  document.getElementById('editClientId').value = '';
  document.getElementById('clientEditName').value = '';
  document.getElementById('clientEditTipo').value = 'Minorista';
  document.getElementById('clientEditPhone').value = '';
  document.getElementById('clientEditAddress').value = '';
  document.getElementById('clientEditNotes').value = '';
  document.getElementById('clientEditModal').classList.add('active');
}

window.openEditClientModal = function(clientId) {
  const c = AppState.clientes.find(x => String(x.id) === String(clientId) || x.nombre === clientId);
  if (!c) return;
  document.getElementById('clientEditModalTitle').textContent = 'Editar Cliente';
  document.getElementById('editClientId').value = c.id || c.nombre;
  document.getElementById('clientEditName').value = c.nombre;
  document.getElementById('clientEditTipo').value = c.tipo === 'Mayorista' ? 'Mayorista' : 'Minorista';
  document.getElementById('clientEditPhone').value = c.telefono;
  document.getElementById('clientEditAddress').value = c.domicilio;
  document.getElementById('clientEditNotes').value = c.notas;
  document.getElementById('clientEditModal').classList.add('active');
};

function handleSaveClient(e) {
  e.preventDefault();
  const id = document.getElementById('editClientId').value;
  const name = document.getElementById('clientEditName').value.trim();
  const tipo = document.getElementById('clientEditTipo').value === 'Mayorista' ? 'Mayorista' : 'Minorista';
  const phone = document.getElementById('clientEditPhone').value.trim();
  const address = document.getElementById('clientEditAddress').value.trim();
  const notes = document.getElementById('clientEditNotes').value.trim();
  if (!name) return;

  const cleanTel = phone.replace(/[^0-9]/g, '');
  let clientObj;
  if (id) {
    clientObj = AppState.clientes.find(x => String(x.id) === String(id) || x.nombre === id);
    if (clientObj) {
      clientObj.nombre = name;
      clientObj.tipo = tipo;
      clientObj.telefono = phone;
      clientObj.telefono_whatsapp = cleanTel;
      clientObj.domicilio = address;
      clientObj.notas = notes;
    }
  } else {
    clientObj = { id: String(Date.now()), nombre: name, tipo, telefono: phone, telefono_whatsapp: cleanTel, domicilio: address, notas, saldo: 0 };
    AppState.clientes.push(clientObj);
  }

  saveLocalData();
  populateClientDatalists();
  renderClientes();
  document.getElementById('clientEditModal').classList.remove('active');

  if (AppState.sheetsApiUrl) {
    fetch(AppState.sheetsApiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: 'guardar_cliente', cliente: clientObj })
    }).catch(console.error);
  }
}

window.deleteClient = function(clientId) {
  const c = AppState.clientes.find(x => String(x.id) === String(clientId) || x.nombre === clientId);
  if (!c) return;
  if (confirm(`¿Eliminar a ${c.nombre}?`)) {
    AppState.clientes = AppState.clientes.filter(x => x !== c);
    saveLocalData();
    populateClientDatalists();
    renderClientes();
  }
};

window.abrirFichaCliente = function(nombreCliente) {
  const cliente = AppState.clientes.find(c => c.nombre === nombreCliente);
  if (!cliente) return;

  document.getElementById('clientModalName').textContent = cliente.nombre;
  document.getElementById('clientModalContact').innerHTML = `📞 ${cliente.telefono || 'Sin tel.'} | 📍 ${cliente.domicilio || 'Sin dirección'}`;

  const compras = AppState.ventas.filter(v => v.cliente && v.cliente.toLowerCase() === cliente.nombre.toLowerCase() && v.estado_entrega === 'Entregado');
  document.getElementById('clientModalTotalVentas').textContent = formatMoney(compras.reduce((a, v) => a + (v.total_ticket || 0), 0));
  document.getElementById('clientModalTotalKilos').textContent = `${compras.reduce((a, v) => a + (v.kg_vendidos || 0), 0).toFixed(1)} Kg`;

  const saldoEl = document.getElementById('clientModalSaldo');
  if (cliente.saldo > 0) {
    saldoEl.textContent = `Debe ${formatMoney(cliente.saldo)}`;
    saldoEl.style.color = 'var(--accent-rose)';
  } else if (cliente.saldo < 0) {
    saldoEl.textContent = `+${formatMoney(Math.abs(cliente.saldo))} a favor`;
    saldoEl.style.color = 'var(--accent-green)';
  } else {
    saldoEl.textContent = '$ 0 (Al día)';
    saldoEl.style.color = 'var(--accent-green)';
  }

  const btnWa = document.getElementById('btnClientModalWhatsApp');
  if (cliente.telefono_whatsapp) {
    btnWa.style.display = 'inline-flex';
    btnWa.href = `https://wa.me/${cliente.telefono_whatsapp}`;
  } else {
    btnWa.style.display = 'none';
  }

  document.getElementById('btnClientModalNewOrder').onclick = () => {
    document.getElementById('clientModal').classList.remove('active');
    openNewTicketModal(cliente.nombre);
  };

  const historyList = document.getElementById('clientModalHistoryList');
  historyList.innerHTML = '';
  const allClientTickets = AppState.ventas.filter(v => v.cliente && v.cliente.toLowerCase() === cliente.nombre.toLowerCase());
  if (allClientTickets.length === 0) {
    historyList.innerHTML = '<div style="color: var(--text-muted); font-size: 0.85rem; padding: 10px;">Sin tickets registrados aún.</div>';
  } else {
    allClientTickets.forEach(v => {
      const row = document.createElement('div');
      row.className = 'list-item';
      row.style.padding = '8px 10px';
      row.innerHTML = `
        <div class="item-main">
          <div style="font-weight: 700; font-size: 0.85rem;">${formatDateAR(v.fecha)} — #${v.id_ticket} (${v.estado_entrega})</div>
          <div style="font-size: 0.75rem; color: var(--text-muted);">${v.detalle_cortes} • ${v.kg_vendidos} Kg</div>
        </div>
        <div style="display: flex; align-items: center; gap: 6px;">
          <strong style="color: var(--accent-green); font-size: 0.9rem;">${formatMoney(v.total_ticket)}</strong>
          <button type="button" class="btn-icon" onclick="event.stopPropagation(); verTicketHistorico('${v.id_ticket}')">📄</button>
          <button type="button" class="btn-icon" onclick="event.stopPropagation(); document.getElementById('clientModal').classList.remove('active'); openEditTicketModal('${v.id_ticket}')">✏️</button>
        </div>
      `;
      historyList.appendChild(row);
    });
  }

  document.getElementById('clientModal').classList.add('active');
};

// ====================================================================
// 11. DASHBOARD, MÉTRICAS & GRÁFICAS (1 FILA POR TICKET)
// ====================================================================
function renderDashboard() {
  const yearSelect = document.getElementById('dashYearFilter');
  const monthSelect = document.getElementById('dashMonthFilter');
  const canalSelect = document.getElementById('dashCanalFilter');
  const filterYear = yearSelect ? yearSelect.value : '2026';
  const filterMonth = monthSelect ? monthSelect.value : 'all';
  const filterCanal = canalSelect ? canalSelect.value : 'all';

  // Métricas contables sobre tickets reales entregados
  const filtered = AppState.ventas.filter(v => {
    if (v.estado_entrega === 'Por Pesar') return false;
    const vDate = v.fecha || '';
    const vYear = vDate ? vDate.split('-')[0] : '2026';
    const vMes = v.mes || getMesNombre(vDate);
    const vCanal = v.canal || 'Minorista';
    if (filterYear !== 'all' && vYear !== filterYear) return false;
    if (filterMonth !== 'all' && vMes.toLowerCase() !== filterMonth.toLowerCase()) return false;
    if (filterCanal !== 'all' && vCanal !== filterCanal) return false;
    return true;
  });

  let periodStr = '';
  if (filterYear === 'all' && filterMonth === 'all') periodStr = 'Histórico Completo (Todos los Años)';
  else if (filterYear !== 'all' && filterMonth === 'all') periodStr = `Año ${filterYear} Completo`;
  else if (filterYear === 'all') periodStr = `Mes de ${filterMonth} (Todos los Años)`;
  else periodStr = `${filterMonth} ${filterYear}`;

  if (filterCanal !== 'all') periodStr += ` • ${filterCanal}`;

  document.getElementById('dashActivePeriodText').textContent = `Período: ${periodStr}`;
  document.getElementById('dashPeriodSalesCountBadge').textContent = `${filtered.length} tickets`;

  let totalFacturado = 0, totalKilos = 0, totalNeto = 0;
  filtered.forEach(v => {
    totalFacturado += Number(v.total_ticket) || 0;
    totalKilos += Number(v.kg_vendidos) || 0;
    totalNeto += Number(v.ganancia_neta) || 0;
  });

  const margenPromedio = totalKilos > 0 ? (totalNeto / totalKilos) : 0;
  document.getElementById('kpiTotalVentas').textContent = formatMoney(totalFacturado);
  document.getElementById('kpiVentasCount').textContent = `${filtered.length} tickets`;
  document.getElementById('kpiTotalKilos').textContent = `${totalKilos.toFixed(1)} Kg`;
  document.getElementById('kpiNetoTotal').textContent = formatMoney(totalNeto);
  document.getElementById('kpiMargenPromedio').textContent = `${formatMoney(margenPromedio)}/Kg`;

  const searchVentaQuery = (document.getElementById('searchVentaInput')?.value || '').toLowerCase().trim();
  const filterPago = document.getElementById('filterVentaPago')?.value || 'todos';

  let listFiltered = filtered;
  if (filterPago === 'pagados') listFiltered = listFiltered.filter(v => (v.saldo_cliente || 0) === 0);
  else if (filterPago === 'pendientes') listFiltered = listFiltered.filter(v => (v.saldo_cliente || 0) > 0);
  else if (filterPago === 'favor') listFiltered = listFiltered.filter(v => (v.saldo_cliente || 0) < 0);

  if (searchVentaQuery) {
    listFiltered = listFiltered.filter(v =>
      (v.cliente && v.cliente.toLowerCase().includes(searchVentaQuery)) ||
      (v.id_ticket && v.id_ticket.toLowerCase().includes(searchVentaQuery)) ||
      (v.detalle_cortes && v.detalle_cortes.toLowerCase().includes(searchVentaQuery)) ||
      (v.observaciones && v.observaciones.toLowerCase().includes(searchVentaQuery))
    );
  }

  document.getElementById('ventasFiltradasBadge').textContent = `${listFiltered.length} tickets`;
  const container = document.getElementById('dashboardVentasList');
  container.innerHTML = '';

  if (listFiltered.length === 0) {
    container.innerHTML = '<div style="color: var(--text-muted); padding: 16px; text-align: center;">No se encontraron tickets con estos filtros.</div>';
    calculateProjectionSimulator();
    return;
  }

  listFiltered.slice(0, 70).forEach(v => {
    const item = document.createElement('div');
    item.className = 'list-item';

    const saldo = Number(v.saldo_cliente) || 0;
    let saldoBadge = '<span class="badge badge-green">Pagó exacto</span>';
    if (saldo > 0) saldoBadge = `<span class="badge badge-red">Debe ${formatMoney(saldo)}</span>`;
    else if (saldo < 0) saldoBadge = `<span class="badge badge-green">+${formatMoney(Math.abs(saldo))} a favor</span>`;

    const cobrarBtn = saldo > 0
      ? `<button type="button" class="btn btn-sm btn-primary" onclick="openCobroModal('${v.id_ticket}')" title="Registrar Pago">💵 Cobrar</button>`
      : '';
    const canalBadge = v.canal === 'Mayorista' ? '<span class="badge badge-purple">📦 Mayorista</span>' : '';

    item.innerHTML = `
      <div class="item-main">
        <div class="item-title">
          ${v.cliente} <span style="font-size: 0.75rem; color: var(--accent-blue); font-weight: normal;">#${v.id_ticket}</span> ${canalBadge}
        </div>
        <div class="item-desc">
          ${formatDateAR(v.fecha)} | ${v.detalle_cortes} • ${v.kg_vendidos} Kg • ${v.medio_pago || 'MP'}
        </div>
        ${v.observaciones ? `<div style="font-size: 0.75rem; color: var(--accent-amber); margin-top: 2px;">📌 ${v.observaciones}</div>` : ''}
      </div>
      <div class="item-actions" style="flex-direction: column; align-items: flex-end; gap: 4px;">
        <div style="display: flex; gap: 6px; align-items: center;">
          ${saldoBadge}
          <strong style="color: var(--accent-green); font-size: 1rem;">${formatMoney(v.total_ticket)}</strong>
        </div>
        <div style="display: flex; gap: 4px; margin-top: 2px;">
          ${cobrarBtn}
          <button type="button" class="btn-icon" onclick="verTicketHistorico('${v.id_ticket}')" title="Ver Ticket">📄</button>
          <button type="button" class="btn-icon" onclick="enviarTicketWhatsApp('${v.id_ticket}')" title="WhatsApp">📲</button>
          <button type="button" class="btn-icon" onclick="openEditTicketModal('${v.id_ticket}')" title="Editar Ticket">✏️</button>
          <button type="button" class="btn-icon danger" onclick="deleteTicket('${v.id_ticket}')" title="Eliminar Ticket">🗑️</button>
        </div>
      </div>
    `;
    container.appendChild(item);
  });

  calculateProjectionSimulator();
}

function calculateProjectionSimulator() {
  const metaGanancia = parseFloat(document.getElementById('inputMetaGanancia').value) || 1500000;
  const delivered = AppState.ventas.filter(v => v.estado_entrega !== 'Por Pesar');
  const mesesDistintos = new Set(delivered.map(v => v.mes)).size || 1;
  const totalFacturadoHist = delivered.reduce((acc, v) => acc + (v.total_ticket || 0), 0);
  const totalGananciaHist = delivered.reduce((acc, v) => acc + (v.ganancia_neta || 0), 0);
  const totalKilosHist = delivered.reduce((acc, v) => acc + (v.kg_vendidos || 0), 0);

  document.getElementById('projFacturacionMes').textContent = formatMoney(totalFacturadoHist / mesesDistintos);
  document.getElementById('projGananciaMes').textContent = formatMoney(totalGananciaHist / mesesDistintos);
  const margenPromKg = totalKilosHist > 0 ? (totalGananciaHist / totalKilosHist) : 2500;
  const kilosNecesarios = metaGanancia / (margenPromKg || 2500);
  document.getElementById('metaKilosResult').textContent = `Para ganar ${formatMoney(metaGanancia)} netos necesitás vender ~${kilosNecesarios.toFixed(0)} Kg este mes.`;
}

function renderCharts() {
  if (typeof Chart === 'undefined') return;
  const yearSelect = document.getElementById('dashYearFilter');
  const monthSelect = document.getElementById('dashMonthFilter');
  const canalSelect = document.getElementById('dashCanalFilter');
  const filterYear = yearSelect ? yearSelect.value : '2026';
  const filterMonth = monthSelect ? monthSelect.value : 'all';
  const filterCanal = canalSelect ? canalSelect.value : 'all';

  const mesesOrdenados = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
  const salesByMonth = {}, profitByMonth = {};
  mesesOrdenados.forEach(m => { salesByMonth[m] = 0; profitByMonth[m] = 0; });

  AppState.ventas.forEach(v => {
    if (v.estado_entrega === 'Por Pesar') return;
    if (filterCanal !== 'all' && (v.canal || 'Minorista') !== filterCanal) return;
    const vDate = v.fecha || '';
    const vYear = vDate ? vDate.split('-')[0] : '2026';
    if (filterYear === 'all' || vYear === filterYear) {
      const m = v.mes || getMesNombre(vDate);
      if (m && salesByMonth[m] !== undefined) {
        salesByMonth[m] += (Number(v.total_ticket) || 0);
        profitByMonth[m] += (Number(v.ganancia_neta) || 0);
      }
    }
  });

  const activeMonths = mesesOrdenados.filter(m =>
    ["Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"].includes(m) || salesByMonth[m] > 0
  );

  const ctxMonthly = document.getElementById('monthlyEvolutionChart');
  if (ctxMonthly) {
    if (AppState.charts.monthly) AppState.charts.monthly.destroy();
    AppState.charts.monthly = new Chart(ctxMonthly, {
      type: 'bar',
      data: {
        labels: activeMonths,
        datasets: [
          { label: `Facturación (${filterYear === 'all' ? 'Histórico' : filterYear}) $`, data: activeMonths.map(m => salesByMonth[m]), backgroundColor: 'rgba(59, 130, 246, 0.75)', borderRadius: 6 },
          { label: `Ganancia Neta (${filterYear === 'all' ? 'Histórico' : filterYear}) $`, data: activeMonths.map(m => profitByMonth[m]), backgroundColor: 'rgba(16, 185, 129, 0.85)', borderRadius: 6 }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { labels: { color: '#94a3b8', font: { size: 11 } } },
          tooltip: { callbacks: { label: (ctx) => `${ctx.dataset.label}: ${formatMoney(ctx.raw)}` } }
        },
        scales: {
          x: { ticks: { color: '#94a3b8' }, grid: { display: false } },
          y: {
            ticks: { color: '#94a3b8', callback: (v) => '$' + (v >= 1000000 ? (v / 1000000).toFixed(1) + 'M' : (v / 1000).toFixed(0) + 'k') },
            grid: { color: '#2a3756' }
          }
        }
      }
    });
  }

  // Demanda por corte leyendo desde ticket.items[]
  const cutsTally = {};
  AppState.ventas.forEach(v => {
    if (v.estado_entrega === 'Por Pesar') return;
    const vDate = v.fecha || '';
    const vYear = vDate ? vDate.split('-')[0] : '2026';
    const vMes = v.mes || getMesNombre(vDate);
    if (filterYear !== 'all' && vYear !== filterYear) return;
    if (filterMonth !== 'all' && vMes.toLowerCase() !== filterMonth.toLowerCase()) return;
    if (filterCanal !== 'all' && (v.canal || 'Minorista') !== filterCanal) return;

    (v.items || []).forEach(it => {
      if (it.corte) cutsTally[it.corte] = roundKilos((cutsTally[it.corte] || 0) + (Number(it.kg_vendidos) || 0));
    });
  });

  const sortedCuts = Object.entries(cutsTally).sort((a, b) => b[1] - a[1]).slice(0, 7);
  const ctxCuts = document.getElementById('cutsVolumeChart');
  if (ctxCuts) {
    if (AppState.charts.cuts) AppState.charts.cuts.destroy();
    const chartTitle = filterMonth !== 'all' ? filterMonth : (filterYear !== 'all' ? `Año ${filterYear}` : 'Histórico');
    AppState.charts.cuts = new Chart(ctxCuts, {
      type: 'bar',
      data: {
        labels: sortedCuts.map(c => c[0]),
        datasets: [{
          label: `Kilos Vendidos (${chartTitle})`,
          data: sortedCuts.map(c => c[1]),
          backgroundColor: ['rgba(16, 185, 129, 0.85)', 'rgba(59, 130, 246, 0.85)', 'rgba(139, 92, 246, 0.85)', 'rgba(245, 158, 11, 0.85)', 'rgba(244, 63, 94, 0.85)', 'rgba(20, 184, 166, 0.85)', 'rgba(99, 102, 241, 0.85)'],
          borderRadius: 6
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        indexAxis: 'y',
        plugins: { legend: { display: false } },
        scales: {
          x: { ticks: { color: '#94a3b8' }, grid: { color: '#2a3756' } },
          y: { ticks: { color: '#f8fafc', font: { weight: 'bold' } }, grid: { display: false } }
        }
      }
    });
  }
}

// ====================================================================
// 12. SINCRONIZACIÓN BIDIRECCIONAL CON GOOGLE SHEETS
// ====================================================================
function initAutoSync() {
  const interval = (typeof CONFIG !== 'undefined' && CONFIG.AUTO_SYNC_INTERVAL) ? CONFIG.AUTO_SYNC_INTERVAL : 60000;
  window.addEventListener('online', () => syncFromSheetsSilently());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') syncFromSheetsSilently();
  });
  setInterval(() => {
    if (document.visibilityState === 'visible') syncFromSheetsSilently();
  }, interval);
}

function updateStatusBadge(state) {
  const statusEl = document.getElementById('connectionStatus');
  const textEl = document.getElementById('statusText');
  if (!statusEl || !textEl) return;

  if (state === 'syncing') {
    statusEl.style.borderColor = 'rgba(59, 130, 246, 0.4)';
    statusEl.style.color = 'var(--accent-blue)';
    textEl.textContent = 'Sincronizando...';
  } else if (state === 'connected') {
    statusEl.style.borderColor = 'rgba(16, 185, 129, 0.4)';
    statusEl.style.color = 'var(--accent-green)';
    textEl.textContent = 'En vivo (Google Sheets)';
  } else {
    statusEl.style.borderColor = 'rgba(245, 158, 11, 0.4)';
    statusEl.style.color = 'var(--accent-amber)';
    textEl.textContent = 'Modo Local (Offline)';
  }
}

function checkConnectionStatus() {
  updateStatusBadge(AppState.sheetsApiUrl && AppState.sheetsApiUrl.includes('script.google.com') ? 'connected' : 'offline');
}

async function syncFromSheetsSilently() {
  if (!AppState.sheetsApiUrl || AppState.isSyncing) return;
  AppState.isSyncing = true;
  updateStatusBadge('syncing');

  try {
    const res = await fetch(AppState.sheetsApiUrl + '?action=all');
    const json = await res.json();

    if (json.status === 'success' && json.data) {
      if (json.data.productos && json.data.productos.length > 0) {
        AppState.productos = json.data.productos.map(normalizeProduct);
      }
      if (json.data.clientes && json.data.clientes.length > 0) {
        AppState.clientes = json.data.clientes.map(normalizeClient);
      }
      if (json.data.ventas && json.data.ventas.length > 0) {
        AppState.ventas = mergeVentasWithSheets(json.data.ventas);
      }
      if (json.data.lucas && json.data.lucas.length > 0) {
        const cleanedLucas = json.data.lucas
          .map(normalizeMovimientoLucas)
          .filter(m => m.fecha || (m.concepto && m.concepto !== 'Movimiento') || m.pago_a_proveedor !== 0 || m.costo_carne !== 0);
        if (cleanedLucas.length > 0) {
          AppState.proveedor = cleanedLucas;
        }
      }
      if (json.data.ofertas && json.data.ofertas.length > 0) {
        AppState.ofertas = json.data.ofertas;
      }

      recalculateProveedorBalances();
      calculateClientBalances();
      saveLocalData();
      populateProductSelects();
      populateClientDatalists();
      populatePeriodFilters(false);
      renderTickets();
      renderProveedor();
      renderDashboard();
      renderCharts();
      renderCortesCatalog();
      renderOffersList();
      renderClientes();
      updateStatusBadge('connected');
    }
  } catch (err) {
    updateStatusBadge('offline');
  } finally {
    AppState.isSyncing = false;
  }
}

async function syncFromSheets() {
  if (!AppState.sheetsApiUrl) {
    alert('Ingresá y guardá la URL de la Web App arriba.');
    return;
  }
  await syncFromSheetsSilently();
  alert('¡Datos sincronizados con Google Sheets con éxito!');
}

function exportarBackupJSON() {
  const backup = {
    fecha_respaldo: new Date().toISOString(),
    empresa: "Carnes Premium",
    productos: AppState.productos,
    clientes: AppState.clientes,
    ventas: AppState.ventas,
    proveedor: AppState.proveedor,
    ofertas: AppState.ofertas
  };

  const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(backup, null, 2));
  const downloadAnchor = document.createElement('a');
  downloadAnchor.setAttribute("href", dataStr);
  downloadAnchor.setAttribute("download", `carnespremium_backup_${new Date().toISOString().split('T')[0]}.json`);
  document.body.appendChild(downloadAnchor);
  downloadAnchor.click();
  downloadAnchor.remove();
}

async function exportarTodasLasVentasASheets() {
  if (!AppState.sheetsApiUrl) {
    alert('Ingresá y guardá la URL de la Web App.');
    return;
  }
  if (!confirm(`¿Subir todos los tickets (${AppState.ventas.length} filas) a la hoja VENTAS de Google Sheets?\n\nEsto unificará tu hoja VENTAS con el formato limpio de 1 fila por ticket.`)) {
    return;
  }
  updateStatusBadge('syncing');
  try {
    const res = await fetch(AppState.sheetsApiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: 'sincronizar_todo_historico', ventas: AppState.ventas })
    });
    const json = await res.json();
    if (json.status === 'success') {
      alert(`¡Éxito! Se sincronizaron ${AppState.ventas.length} tickets en la hoja VENTAS.`);
      updateStatusBadge('connected');
    } else {
      alert(`Aviso de Google Sheets: ${json.message}`);
      updateStatusBadge('connected');
    }
  } catch (err) {
    alert(`Error al conectar con Google Sheets: ${err.message}`);
    updateStatusBadge('offline');
  }
}
