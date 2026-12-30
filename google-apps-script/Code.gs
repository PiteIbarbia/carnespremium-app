/**
 * ====================================================================
 * CARNES PREMIUM — SISTEMA INTEGRAL UNIFICADO (GOOGLE SHEETS BACKEND)
 * Planilla oficial: https://docs.google.com/spreadsheets/d/1HKFo5onbdDSg_-8_sXxRDaHbBg7pQsMiuGRqYYWy-IE/edit
 * 
 * Características:
 * 1. Formato limpio: 1 FILA = 1 TICKET en la hoja VENTAS (con fórmulas vivas de Saldo y Estado de Pago).
 * 2. Sincronización bidireccional con la App (Tickets, Cuenta Lucas, Cortes y Clientes).
 * 3. Normalización inteligente de columnas e IDs únicos.
 * ====================================================================
 */

const VENTAS_HEADERS = [
  'ID_TICKET', 'FECHA', 'FECHA_ENTREGA', 'MES', 'CLIENTE', 'CANAL', 'DETALLE_CORTES',
  'KG_TOTALES', 'COSTO_TOTAL', 'SUBTOTAL', 'DESCUENTO', 'TOTAL_TICKET',
  'GANANCIA_NETA', 'ETAPA_MARGEN', 'ESTADO_ENTREGA', 'RETIRADO_LUCAS',
  'MEDIO_PAGO', 'COBRO_EFECTIVO', 'COBRO_DIGITAL', 'MONTO_RECIBIDO',
  'SALDO_CLIENTE', 'ESTADO_PAGO', 'PAGO_DIRECTO_LUCAS', 'OBSERVACIONES', 'ITEMS_JSON'
];

function onOpen() {
  const ui = SpreadsheetApp.getUi();
  ui.createMenu('🥩 Carnes Premium')
    .addItem('📋 Crear / Verificar Hoja VENTAS', 'menuVerificarHojaVentas')
    .addItem('📊 Recalcular Fórmulas de Saldos', 'menuRecalcularTodo')
    .addItem('💾 Generar Respaldo Interno', 'menuGenerarRespaldo')
    .addSeparator()
    .addItem('ℹ️ Estado de la Conexión Web App', 'mostrarInfoAPI')
    .addToUi();
}

function obtenerHoja(ss, nombres) {
  for (let i = 0; i < nombres.length; i++) {
    const s = ss.getSheetByName(nombres[i]);
    if (s) return s;
  }
  const allSheets = ss.getSheets();
  for (let i = 0; i < allSheets.length; i++) {
    const name = allSheets[i].getName().trim().toLowerCase();
    for (let j = 0; j < nombres.length; j++) {
      if (name === nombres[j].trim().toLowerCase()) return allSheets[i];
    }
  }
  return null;
}

function asegurarHojaVentas(ss) {
  let sheet = obtenerHoja(ss, ['VENTAS', 'Ventas', 'Registro de Ventas']);
  if (!sheet) {
    sheet = ss.insertSheet('VENTAS');
    sheet.getRange(1, 1, 1, VENTAS_HEADERS.length).setValues([VENTAS_HEADERS]);
    sheet.getRange(1, 1, 1, VENTAS_HEADERS.length).setBackground('#1e293b').setFontColor('#ffffff').setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

/**
 * ENDPOINT GET: Retorna productos, clientes, ventas (tickets), proveedor y ofertas
 */
function doGet(e) {
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const action = (e && e.parameter && e.parameter.action) ? e.parameter.action : 'all';

    let data = {};

    if (action === 'all' || action === 'productos') {
      const sheetProd = obtenerHoja(ss, ['Cortes de Carne', 'Cortes', 'PRODUCTOS', 'Productos']);
      data.productos = leerCortesComoJSON(sheetProd);
    }

    if (action === 'all' || action === 'clientes') {
      const sheetCli = obtenerHoja(ss, ['Clientes', 'CLIENTES', 'cta cte clientes']);
      data.clientes = leerClientesComoJSON(sheetCli);
    }

    if (action === 'all' || action === 'ventas') {
      const sheetVentas = asegurarHojaVentas(ss);
      data.ventas = leerVentasComoJSON(sheetVentas);
    }

    if (action === 'all' || action === 'proveedor') {
      const sheetLucas = obtenerHoja(ss, ['cta cte Lucas', 'Cta cte Lucas', 'PROVEEDOR', 'Proveedor', 'Lucas', 'LUCAS']);
      data.lucas = leerLucasComoJSON(sheetLucas);
    }

    if (action === 'all' || action === 'ofertas') {
      const sheetOfertas = obtenerHoja(ss, ['OFERTAS', 'Ofertas', 'Promociones']);
      data.ofertas = leerHojaComoJSON(sheetOfertas);
    }

    return ContentService.createTextOutput(JSON.stringify({ status: 'success', data: data }))
      .setMimeType(ContentService.MimeType.JSON);

  } catch (error) {
    return ContentService.createTextOutput(JSON.stringify({ status: 'error', message: error.toString() }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}

/**
 * ENDPOINT POST: Sincroniza tickets (1 fila por ticket), cuenta Lucas, cortes y clientes
 */
function doPost(e) {
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const payload = JSON.parse(e.postData.contents);
    const action = payload.action;

    // A. SINCRONIZACIÓN COMPLETA DE TICKETS (1 FILA = 1 TICKET CON FÓRMULAS VIVAS)
    if (action === 'sincronizar_todo_historico') {
      const sheetVentas = asegurarHojaVentas(ss);
      const ventas = payload.ventas || [];

      // Actualizar encabezados al esquema unificado 1 fila por ticket
      sheetVentas.getRange(1, 1, 1, VENTAS_HEADERS.length).setValues([VENTAS_HEADERS]);
      sheetVentas.getRange(1, 1, 1, VENTAS_HEADERS.length).setBackground('#1e293b').setFontColor('#ffffff').setFontWeight('bold');
      sheetVentas.setFrozenRows(1);

      const lastRow = sheetVentas.getLastRow();
      if (lastRow > 1) {
        sheetVentas.getRange(2, 1, lastRow - 1, Math.max(VENTAS_HEADERS.length, sheetVentas.getLastColumn())).clearContent();
      }

      if (ventas.length > 0) {
        const rows = ventas.map(function(v, idx) {
          const r = idx + 2;
          const formulaSaldo = '=L' + r + '-T' + r;
          const formulaEstadoPago = '=IF(U' + r + '=0,"Pagó",IF(U' + r + '<0,"A favor","Saldo Pendiente"))';
          const detalle = v.detalle_cortes || v.corte || '';
          const itemsJson = Array.isArray(v.items) ? JSON.stringify(v.items) : (v.items_json || '[]');
          const canal = (String(v.canal || 'Minorista').trim().toLowerCase() === 'mayorista') ? 'Mayorista' : 'Minorista';

          return [
            v.id_ticket || v.id || ('TCK-' + r),
            v.fecha ? String(v.fecha).split('T')[0] : '',
            v.fecha_entrega ? String(v.fecha_entrega).split('T')[0] : (v.fecha ? String(v.fecha).split('T')[0] : ''),
            v.mes || '',
            v.cliente || '',
            canal,
            detalle,
            Number(v.kg_vendidos) || 0,
            Number(v.costo_total) || 0,
            Number(v.subtotal_venta) || Number(v.total_ticket) || Number(v.total_venta) || 0,
            Number(v.descuento_ticket) || 0,
            Number(v.total_ticket) || Number(v.total_venta) || 0,
            Number(v.ganancia_neta) || 0,
            v.etapa_margen || '',
            v.estado_entrega || 'Entregado',
            v.retirado_lucas ? 'SI' : 'NO',
            v.medio_pago || 'MercadoPago',
            Number(v.cobro_efectivo) || 0,
            Number(v.cobro_digital) || 0,
            Number(v.monto_recibido) || 0,
            formulaSaldo,
            formulaEstadoPago,
            v.pago_directo_lucas ? 'SI' : 'NO',
            v.observaciones || '',
            itemsJson
          ];
        });

        sheetVentas.getRange(2, 1, rows.length, VENTAS_HEADERS.length).setValues(rows);
      }

      return ContentService.createTextOutput(JSON.stringify({ status: 'success', message: 'Se sincronizaron ' + ventas.length + ' tickets en VENTAS' }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    // B. TICKET INDIVIDUAL (Compatibilidad directa)
    if (action === 'nuevo_ticket_multicorte' || action === 'nueva_venta') {
      const sheetVentas = asegurarHojaVentas(ss);
      const t = payload.ticket || payload.venta;
      const items = t.items || [{
        corte: t.corte || 'Carne',
        kg_vendidos: Number(t.kg_vendidos) || 0,
        costo_x_kg: Number(t.costo_x_kg) || 0,
        costo_total: Number(t.costo_total) || 0,
        precio_x_kg: Number(t.precio_x_kg) || 0,
        subtotal: Number(t.subtotal_venta || t.total_venta) || 0,
        ganancia_neta: Number(t.ganancia_neta) || 0
      }];
      const nextRow = Math.max(2, sheetVentas.getLastRow() + 1);
      const fecha = t.fecha || Utilities.formatDate(new Date(), "GMT-3", "yyyy-MM-dd");
      const detalle = t.detalle_cortes || items.map(function(it) { return it.corte + ' (' + it.kg_vendidos + ' Kg)'; }).join(' + ');
      const kgTotal = items.reduce(function(a, b) { return a + (Number(b.kg_vendidos) || 0); }, 0);
      const costoTotal = items.reduce(function(a, b) { return a + (Number(b.costo_total) || 0); }, 0);

      const canal = (String(t.canal || 'Minorista').trim().toLowerCase() === 'mayorista') ? 'Mayorista' : 'Minorista';

      sheetVentas.getRange(nextRow, 1, 1, VENTAS_HEADERS.length).setValues([[
        t.id_ticket || ('TCK-' + Date.now().toString().slice(-6)),
        fecha,
        t.fecha_entrega || fecha,
        t.mes || '',
        t.cliente || '',
        canal,
        detalle,
        kgTotal,
        costoTotal,
        Number(t.subtotal || t.subtotal_venta || t.total_venta) || 0,
        Number(t.descuento || t.descuento_ticket) || 0,
        Number(t.total_ticket || t.total_venta) || 0,
        Number(t.ganancia_neta) || 0,
        fecha <= '2026-06-22' ? '50% Compartida' : '100% Directa',
        t.estado_entrega || 'Entregado',
        t.retirado_lucas ? 'SI' : 'NO',
        t.medio_pago || 'MercadoPago',
        Number(t.cobro_efectivo) || 0,
        Number(t.cobro_digital) || 0,
        Number(t.monto_recibido) || 0,
        '=L' + nextRow + '-T' + nextRow,
        '=IF(U' + nextRow + '=0,"Pagó",IF(U' + nextRow + '<0,"A favor","Saldo Pendiente"))',
        t.pago_directo_lucas ? 'SI' : 'NO',
        t.observaciones || '',
        JSON.stringify(items)
      ]]);

      return ContentService.createTextOutput(JSON.stringify({ status: 'success', message: 'Ticket guardado en VENTAS' }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    // C. GUARDAR / EDITAR CORTE DE CARNE
    if (action === 'guardar_corte') {
      let sheetCortes = obtenerHoja(ss, ['Cortes de Carne', 'Cortes', 'PRODUCTOS', 'Productos']);
      if (!sheetCortes) {
        sheetCortes = ss.insertSheet('Cortes de Carne');
        sheetCortes.appendRow(['Corte', 'Costo x Kg (Lucas)', 'Precio x Kg (vta)', 'Ganancia x Kg', 'Notas', 'Precio Mayorista ($/Kg)']);
      }
      const c = payload.corte;
      const data = sheetCortes.getDataRange().getValues();
      if (data.length > 0 && !data[0][5]) {
        sheetCortes.getRange(1, 6).setValue('Precio Mayorista ($/Kg)');
      }
      const precioMayorista = Number(c.precio_mayorista) || 0;
      let updated = false;

      for (let i = 1; i < data.length; i++) {
        if (String(data[i][0]).trim().toLowerCase() === String(c.corte).trim().toLowerCase()) {
          sheetCortes.getRange(i + 1, 2).setValue(Number(c.costo_kg));
          sheetCortes.getRange(i + 1, 3).setValue(Number(c.precio_kg));
          sheetCortes.getRange(i + 1, 4).setValue(Number(c.precio_kg) - Number(c.costo_kg));
          if (c.notas !== undefined) sheetCortes.getRange(i + 1, 5).setValue(c.notas);
          sheetCortes.getRange(i + 1, 6).setValue(precioMayorista);
          updated = true;
          break;
        }
      }
      if (!updated) {
        sheetCortes.appendRow([c.corte, Number(c.costo_kg), Number(c.precio_kg), Number(c.precio_kg) - Number(c.costo_kg), c.notas || '', precioMayorista]);
      }
      return ContentService.createTextOutput(JSON.stringify({ status: 'success', message: 'Corte guardado en planilla' }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    // D. GUARDAR / EDITAR CLIENTE
    if (action === 'guardar_cliente') {
      let sheetCli = obtenerHoja(ss, ['Clientes', 'CLIENTES', 'cta cte clientes']);
      if (!sheetCli) {
        sheetCli = ss.insertSheet('Clientes');
        sheetCli.appendRow(['Cliente', 'Teléfono / Contacto', 'Domicilio', 'Notas', 'Tipo']);
      }
      const cli = payload.cliente;
      const data = sheetCli.getDataRange().getValues();
      if (data.length > 0 && !data[0][4]) {
        sheetCli.getRange(1, 5).setValue('Tipo');
      }
      const tipoCli = (String(cli.tipo || 'Minorista').trim().toLowerCase() === 'mayorista') ? 'Mayorista' : 'Minorista';
      let updated = false;

      for (let i = 1; i < data.length; i++) {
        if (String(data[i][0]).trim().toLowerCase() === String(cli.nombre).trim().toLowerCase()) {
          if (cli.telefono !== undefined) sheetCli.getRange(i + 1, 2).setValue(cli.telefono);
          if (cli.domicilio !== undefined) sheetCli.getRange(i + 1, 3).setValue(cli.domicilio);
          if (cli.notas !== undefined) sheetCli.getRange(i + 1, 4).setValue(cli.notas);
          sheetCli.getRange(i + 1, 5).setValue(tipoCli);
          updated = true;
          break;
        }
      }
      if (!updated) {
        sheetCli.appendRow([cli.nombre, cli.telefono || '', cli.domicilio || '', cli.notas || '', tipoCli]);
      }
      return ContentService.createTextOutput(JSON.stringify({ status: 'success', message: 'Cliente guardado en planilla' }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    // E. SINCRONIZAR TABLA COMPLETA DE PROVEEDOR (cta cte Lucas)
    if (action === 'sincronizar_proveedor') {
      let sheetLucas = obtenerHoja(ss, ['cta cte Lucas', 'Cta cte Lucas', 'PROVEEDOR', 'Proveedor', 'Lucas']);
      if (!sheetLucas) {
        sheetLucas = ss.insertSheet('cta cte Lucas');
        sheetLucas.appendRow(['fecha', 'concepto', 'Medio d pago', 'pague', 'costo carne', 'saldo', 'notas']);
      }

      const lista = payload.proveedor || [];
      const lastRow = sheetLucas.getLastRow();
      if (lastRow > 1) {
        sheetLucas.getRange(2, 1, lastRow - 1, Math.max(7, sheetLucas.getLastColumn())).clearContent();
      }

      if (lista.length > 0) {
        const rows = lista.map(function(m, idx) {
          const rowNum = idx + 2;
          const formulaSaldo = rowNum === 2 ? '=E2-D2' : '=F' + (rowNum - 1) + '+E' + rowNum + '-D' + rowNum;
          return [
            m.fecha ? String(m.fecha).split('T')[0] : '',
            m.concepto || 'Movimiento',
            m.medio_pago || 'MercadoPago',
            Number(m.pago_a_proveedor) || 0,
            Number(m.costo_carne) || 0,
            formulaSaldo,
            m.notas || ''
          ];
        });
        sheetLucas.getRange(2, 1, rows.length, 7).setValues(rows);
      }

      return ContentService.createTextOutput(JSON.stringify({ status: 'success', message: 'Cuenta corriente de Lucas actualizada (' + lista.length + ' movimientos)' }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    return ContentService.createTextOutput(JSON.stringify({ status: 'error', message: 'Acción no reconocida' }))
      .setMimeType(ContentService.MimeType.JSON);

  } catch (error) {
    return ContentService.createTextOutput(JSON.stringify({ status: 'error', message: error.toString() }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}

/**
 * Lectura para CORTES DE CARNE
 */
function leerCortesComoJSON(sheet) {
  if (!sheet) return [];
  const rows = sheet.getDataRange().getValues();
  if (rows.length < 2) return [];
  const headers = rows[0].map(h => String(h).trim().toLowerCase().replace(/[\s\/\-\.]+/g, '_'));
  const list = [];

  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    if (row[0] === '' && row[1] === '') continue;
    let obj = {};
    for (let j = 0; j < headers.length; j++) obj[headers[j]] = row[j];
    const corte = obj.corte || obj.producto || row[0] || '';
    if (!corte) continue;
    const costo = Number(obj.costo_x_kg || obj.costo_kg || obj['costo_x_kg_(lucas)'] || row[1] || 0);
    const precio = Number(obj.precio_x_kg || obj.precio_kg || obj['precio_x_kg_(vta)'] || row[2] || 0);
    const precioMayorista = Number(obj['precio_mayorista_($_kg)'] || obj.precio_mayorista || obj.mayorista || obj.precio_mayorista_kg || row[5] || 0);
    list.push({
      id: String(i),
      corte: String(corte).trim(),
      costo_kg: costo,
      precio_kg: precio,
      precio_mayorista: precioMayorista,
      ganancia_kg: Number(obj.ganancia_x_kg || obj.ganancia_kg || row[3] || 0) || (precio - costo),
      notas: obj.notas || ''
    });
  }
  return list;
}

/**
 * Lectura para CLIENTES
 */
function leerClientesComoJSON(sheet) {
  if (!sheet) return [];
  const rows = sheet.getDataRange().getValues();
  if (rows.length < 2) return [];
  const headers = rows[0].map(h => String(h).trim().toLowerCase().replace(/[\s\/\-\.]+/g, '_'));
  const list = [];

  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    if (row[0] === '' && row[1] === '') continue;
    let obj = {};
    for (let j = 0; j < headers.length; j++) obj[headers[j]] = row[j];
    const nombre = obj.cliente || obj.nombre || row[0] || '';
    if (!nombre) continue;
    const tel = String(obj.teléfono_contacto || obj['teléfono_/_contacto'] || obj.telefono || row[1] || '');
    const tipoRaw = String(obj.tipo || obj.canal || row[4] || 'Minorista').trim().toLowerCase();
    list.push({
      id: String(i),
      nombre: String(nombre).trim(),
      telefono: tel,
      telefono_whatsapp: tel.replace(/[^0-9]/g, ''),
      domicilio: String(obj.domicilio || row[2] || '').trim(),
      notas: String(obj.notas || row[3] || '').trim(),
      tipo: tipoRaw === 'mayorista' ? 'Mayorista' : 'Minorista'
    });
  }
  return list;
}

/**
 * Lectura para VENTAS (soporta formato nuevo 1 fila/ticket y formato anterior compatible)
 */
function leerVentasComoJSON(sheet) {
  if (!sheet) return [];
  const rows = sheet.getDataRange().getValues();
  if (rows.length < 2) return [];
  const headers = rows[0].map(h => String(h).trim().toLowerCase().replace(/[\s\/\-\.]+/g, '_'));
  const round2 = (n) => {
    const r = Math.round((Number(n) || 0) * 100) / 100;
    return Math.abs(r) < 0.01 ? 0 : r;
  };
  const list = [];

  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    if (row.every(c => c === '')) continue;

    let obj = {};
    for (let j = 0; j < headers.length; j++) obj[headers[j]] = row[j];

    const fmtDate = (val) => {
      if (val instanceof Date) return Utilities.formatDate(val, "GMT-3", "yyyy-MM-dd");
      return val ? String(val).split('T')[0] : '';
    };

    const fecha = fmtDate(obj.fecha);
    const fechaEntrega = fmtDate(obj.fecha_entrega) || fecha;
    const idTicket = String(obj.id_ticket || ('TCK-' + i));
    const totalTicket = round2(obj.total_ticket || obj.total_venta || obj.subtotal || obj.subtotal_venta || 0);
    const recibido = obj.monto_recibido !== undefined && obj.monto_recibido !== '' ? round2(obj.monto_recibido) : totalTicket;
    const saldo = obj.saldo_cliente !== undefined && obj.saldo_cliente !== '' ? round2(obj.saldo_cliente) : round2(totalTicket - recibido);

    let items = [];
    if (obj.items_json && typeof obj.items_json === 'string' && obj.items_json.trim().startsWith('[')) {
      try { items = JSON.parse(obj.items_json); } catch (e) {}
    }

    list.push({
      id: idTicket,
      id_ticket: idTicket,
      fecha: fecha,
      fecha_entrega: fechaEntrega,
      mes: String(obj.mes || ''),
      cliente: String(obj.cliente || '').trim(),
      canal: String(obj.canal || 'Minorista').trim().toLowerCase() === 'mayorista' ? 'Mayorista' : 'Minorista',
      detalle_cortes: String(obj.detalle_cortes || obj.corte || ''),
      corte: String(obj.corte || obj.detalle_cortes || '').trim(),
      kg_vendidos: Number(obj.kg_totales || obj.kg_vendidos || 0),
      costo_x_kg: Number(obj.costo_x_kg || 0),
      costo_total: round2(obj.costo_total || 0),
      precio_x_kg: Number(obj.precio_x_kg || 0),
      subtotal_venta: round2(obj.subtotal || obj.subtotal_venta || totalTicket),
      descuento_ticket: round2(obj.descuento || obj.descuento_ticket || 0),
      total_ticket: totalTicket,
      total_venta: obj.total_venta !== undefined && obj.total_venta !== '' ? round2(obj.total_venta) : totalTicket,
      ganancia_neta: round2(obj.ganancia_neta || obj.ganancia_neta_item || 0),
      etapa_margen: String(obj.etapa_margen || ''),
      estado_entrega: String(obj.estado_entrega || 'Entregado'),
      retirado_lucas: String(obj.retirado_lucas || 'SI').toUpperCase() === 'SI',
      pago_directo_lucas: String(obj.pago_directo_lucas || 'NO').toUpperCase() === 'SI',
      medio_pago: String(obj.medio_pago || 'MercadoPago'),
      cobro_efectivo: round2(obj.cobro_efectivo || 0),
      cobro_digital: round2(obj.cobro_digital || 0),
      monto_recibido: recibido,
      saldo_cliente: saldo,
      estado_pago: String(obj.estado_pago || (saldo === 0 ? 'Pagó' : (saldo < 0 ? 'A favor' : 'Saldo Pendiente'))),
      observaciones: String(obj.observaciones || ''),
      items_json: obj.items_json || '',
      items: items
    });
  }
  return list;
}

/**
 * Lectura para cta cte Lucas
 */
function leerLucasComoJSON(sheet) {
  if (!sheet) return [];
  const rows = sheet.getDataRange().getValues();
  if (rows.length < 2) return [];
  const headers = rows[0].map(h => String(h).trim().toLowerCase().replace(/[\s\/\-\.]+/g, '_'));
  const list = [];

  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    if (row[0] === '' && row[1] === '' && row[3] === '' && row[4] === '') continue;
    let obj = {};
    for (let j = 0; j < headers.length; j++) obj[headers[j]] = row[j];

    let fechaStr = '';
    if (obj.fecha instanceof Date) fechaStr = Utilities.formatDate(obj.fecha, "GMT-3", "yyyy-MM-dd");
    else if (obj.fecha) fechaStr = String(obj.fecha).split('T')[0];

    list.push({
      id: String(i),
      fecha: fechaStr,
      concepto: String(obj.concepto || row[1] || 'Movimiento'),
      medio_pago: String(obj.medio_d_pago || obj.medio_pago || row[2] || 'MercadoPago'),
      pago_a_proveedor: Number(obj.pague || obj.pago_a_proveedor || obj.pago || row[3] || 0),
      costo_carne: Number(obj.costo_carne || obj['le_debo_esto_tiene_q_ser_igual_a_tu_costo_'] || row[4] || 0),
      saldo: Number(obj.saldo || row[5] || 0),
      notas: String(obj.notas || row[6] || '')
    });
  }
  return list;
}

function leerHojaComoJSON(sheet) {
  if (!sheet) return [];
  const rows = sheet.getDataRange().getValues();
  if (rows.length < 2) return [];
  const headers = rows[0].map(h => String(h).trim().toLowerCase().replace(/[\s\/\-\.]+/g, '_'));
  const result = [];
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    if (row.every(cell => cell === '')) continue;
    let obj = {};
    for (let j = 0; j < headers.length; j++) obj[headers[j]] = row[j];
    result.push(obj);
  }
  return result;
}

function menuVerificarHojaVentas() {
  asegurarHojaVentas(SpreadsheetApp.getActiveSpreadsheet());
  SpreadsheetApp.getActiveSpreadsheet().toast('Hoja VENTAS lista (1 fila por ticket).', '🥩 Carnes Premium');
}

function menuRecalcularTodo() {
  SpreadsheetApp.getActiveSpreadsheet().toast('Fórmulas y saldos al día.', '✅ Carnes Premium');
}

function menuGenerarRespaldo() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const nombreCopia = 'Backup Carnes Premium — ' + Utilities.formatDate(new Date(), "GMT-3", "yyyy-MM-dd_HHmm");
  DriveApp.getFileById(ss.getId()).makeCopy(nombreCopia);
  SpreadsheetApp.getActiveSpreadsheet().toast('Copia creada en Drive: ' + nombreCopia, '💾 Respaldo');
}

function mostrarInfoAPI() {
  SpreadsheetApp.getUi().alert(
    'Carnes Premium — API Unificada Activa',
    'Tu planilla funciona en sincronización bidireccional (1 fila = 1 ticket).\nSi editás MONTO_RECIBIDO o ESTADO_ENTREGA en la hoja VENTAS, se refleja automático en tu App.',
    SpreadsheetApp.getUi().ButtonSet.OK
  );
}
