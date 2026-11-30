# 🥩 MANUAL OPERATIVO & GUÍA DE USO — CARNES PREMIUM

> **Manual de Procedimientos y Flujo de Trabajo para el Equipo:** Cómo gestionar pedidos agendados, compras al frigorífico, pesaje real en balanza, cobros, cuentas corrientes (clientes y Lucas), sincronización con Google Sheets y ventas directas con la aplicación.

---

## 🗺️ EL CIRCUITO COMPLETO EN 6 ETAPAS

```
┌─────────────────┐      ┌─────────────────────────┐      ┌─────────────────────────┐
│ 1. TOMA PEDIDO  │ ───► │ 2. ENCARGO FRIGORÍFICO  │ ───► │ 3. RECEPCIÓN Y PESAJE   │
│ (WhatsApp/Llam) │      │ (Consolidado automático)│      │ (Kilos reales exactos)  │
└─────────────────┘      └─────────────────────────┘      └─────────────────────────┘
                                                                       │
                                                                       ▼
┌─────────────────┐      ┌─────────────────────────┐      ┌─────────────────────────┐
│ 6. SINCRONIZADO │ ◄─── │ 5. CTA CTE Y POSTVENTA  │ ◄─── │ 4. COBRO Y TICKET       │
│ (Google Sheets) │      │ (Clientes y Lucas)      │      │ (WhatsApp / Efectivo/MP)│
└─────────────────┘      └─────────────────────────┘      └─────────────────────────┘
```

---

## ETAPA 1: EL CLIENTE HACE UN PEDIDO (PREVENTA / RESERVA)
*Cuando un cliente escribe por WhatsApp o llama durante la semana pidiendo carne para el fin de semana o días posteriores.*

1. Abre la app y toca la pestaña **`📅 Pedidos`** (en la barra inferior de navegación).
2. En la sección **"Agendar Pedido Futuro (Preventa)"**, completa:
   * **Cliente:** Empieza a escribir el nombre (el buscador desplegable te sugerirá los clientes ya registrados).
   * **Fecha de Entrega:** Elige el día pactado en formato argentino `DD/MM/AAAA` (por defecto sugiere el próximo sábado).
   * **Corte Solicitado:** Selecciona el corte (ej: *Vacío, Lomo, Bife de Chorizo, Peceto*).
   * **Kilos Estimados:** Lo que pide el cliente aproximadamente (ej: `2.0` o `3.5`).
   * **Instrucciones / Notas:** Si pidió algo especial (ej: *"Medallones gruesos"*, *"Desgrasado"*, *"Entregar antes de las 13hs"*).
3. Presiona el botón azul **`➕ Guardar Pedido en Agenda`**.
4. **¿Dónde queda?** El pedido queda guardado con estado **"Pendiente"**, se sincroniza con Google Sheets y se suma automáticamente a la lista de compras para el frigorífico.

---

## ETAPA 2: PEDIR LA CARNE AL FRIGORÍFICO / PROVEEDOR
*El día que tienes que encargar la carne de la semana (ej: jueves por la mañana).*

1. Entra a la pestaña **`📅 Pedidos`**.
2. Arriba de todo verás el recuadro **"📦 Consolidado para Proveedor / Frigorífico"**.
   * La app suma automáticamente los kilos exactos de cada corte que necesitas para todos los pedidos de la semana.
   * *Ejemplo:*
     * Vacío: `14.5 Kg`
     * Lomo: `8.2 Kg`
     * Colita de Cuadril: `6.0 Kg`
3. Presiona el botón verde **`📋 Copiar Lista WhatsApp`**.
4. Ve al chat de WhatsApp de Lucas / Frigorífico y presiona **Pegar**.
5. ¡Listo! Encargaste exactamente lo que necesitas sin calcular a mano ni equivocarte de cantidades.

---

## ETAPA 3: LLEGA LA CARNE, PESAJE REAL Y PREPARACIÓN
*La carne llega del frigorífico y preparas los paquetes para cada cliente.*

1. Entra a la pestaña **`📅 Pedidos`**.
2. Busca el pedido del cliente en la lista (puedes buscarlo por nombre en el buscador superior).
3. Presiona el botón verde **`⚡ Convertir a Venta`**.
   * La app te lleva automáticamente a la pestaña **`📝 Vender`** con el cliente y el corte ya precargados.
4. **Poner en la balanza:** Mira el peso real del corte (la carne nunca pesa exacto lo estimado; si pidió 2 kg y la pieza pesa `2.180 kg`, escribe `2.180`).
5. Presiona **`➕ Agregar al Ticket`**.
6. **¿El cliente compró más de un corte? (Carrito Multi-Corte):**
   * Elige el segundo corte en el desplegable.
   * Pon los kilos reales de la balanza.
   * Vuelve a presionar **`➕ Agregar al Ticket`**.
   * Puedes agregar 3, 4 o todos los cortes que quieras en el mismo ticket.
7. **Descuentos o Promociones Especiales:** Si hay una promo activa (ej: descuento por llevar +5 Kg o atención a cliente frecuente), pon el monto en **"Descuento Especial ($)"** y escribe el motivo.

---

## ETAPA 4: ENTREGA, COBRO Y ENVÍO DEL COMPROBANTE
*El cliente retira o le entregas el pedido y abona.*

1. En la misma pantalla **`📝 Vender`**, baja hasta la sección de pago:
2. **Crédito de Billetera previo:** Si el cliente tenía saldo a su favor de una compra anterior, aparecerá un recuadro verde avisándote:
   * *Ejemplo:* `🟢 Annette tiene $3.000 a favor en su billetera.`
   * Al tocar el botón **`🟢 Usar Crédito`**, la app deduce automáticamente ese dinero del total a cobrar.
3. **Medio de Pago:**
   * **MercadoPago**
   * **Efectivo**
   * **Transferencia**
   * **Mixto:** Si paga una parte en efectivo y otra por transferencia, selecciona *Mixto* y anota cuánto entra en cada vía.
4. **Monto Recibido ($):**
   * **Pagó exacto:** Deja el valor igual al total. La app te marcará `✅ Pagó monto exacto`.
   * **Pagó de menos (Queda debiendo):** Si el total era `$45.000` y te pagó `$40.000`, anota `40000`. La app marcará en rojo: `🔴 Saldo adeudado por cliente: Debe $5.000` (saldo positivo en cuenta corriente).
   * **Pagó de más o billete redondo (Saldo a su favor):** Si el total era `$48.200` y te dio `$50.000`, anota `50000`. La app marcará en verde: `🟢 Saldo a favor del cliente: +$1.800` (saldo negativo en cuenta corriente).
5. Presiona **`💾 Guardar Venta`**.
6. Se abrirá automáticamente la ventana del **Ticket Digital**.
7. Presiona **`📲 Ticket x WhatsApp`**:
   * Se abre el WhatsApp del cliente con el mensaje oficial detallado: cortes, kilos, precios por kilo, subtotal, descuentos, total, medio de pago, monto recibido y el estado exacto de su saldo.
   * Solo le das a "Enviar".
8. Vuelve a la pestaña **`📅 Pedidos`** y en el pedido toca el lapicito `✏️` para cambiar el estado a **"Entregado"**.

---

## CASO ESPECIAL: VENTA DIRECTA DE MOSTRADOR / AL PASO
*Viene alguien a comprar directo, sin haber hecho pedido previo.*

1. Entra directo a la pestaña **`📝 Vender`**.
2. Escribe o selecciona el nombre del cliente (si es nuevo, puedes agregarlo en el momento).
3. Elige corte, pon los kilos de la balanza y presiona **`➕ Agregar al Ticket`**.
4. Elige medio de pago, anota el monto recibido y presiona **`💾 Guardar Venta`**.
5. Emite el ticket por WhatsApp en menos de 20 segundos.

---

## ETAPA 5: CUENTAS CORRIENTES Y CONTROL FINANCIERO

### A. Criterio Contable de Clientes (`cta cte clientes`)
* **Saldo Positivo (+)** = **El cliente nos debe dinero**. En la lista de clientes aparece con etiqueta roja: `Debe $X`.
* **Saldo Negativo (-)** = **Tenemos saldo a favor del cliente** (pagó de más o tiene crédito). Aparece con etiqueta verde: `+$X a favor`.
* **Saldo Cero ($0)** = Cuenta al día (`✅ Al día`).

### B. Criterio Contable de Proveedor (`cta cte Lucas`)
Ubicado en la pestaña **`⚙️ Ajustes`**:
* **Saldo Positivo (+)** = **Deuda con Lucas** por mercadería entregada que aún no se pagó (`🔴 Deuda carne: $X`).
* **Saldo Negativo (-)** = **Saldo a favor con Lucas** (se pagó por adelantado o hubo devolución). Aparece en verde (`🟢 A favor: $X`).
* **Registrar Movimiento:** Cada vez que le pagues a Lucas o recibas una factura/entrega de carne, anota la fecha (`DD/MM/AAAA`), concepto, costo de carne o monto pagado y presiona **`➕ Guardar Movimiento`**.

---

## ETAPA 6: CONTROL, MÉTRICAS Y CORRECCIÓN DE ERRORES

### A. Si te equivocaste al cargar una venta (Editar o Borrar)
1. Entra a la pestaña **`📊 Métricas`**.
2. Baja a la sección **"Registro Histórico de Ventas"**.
3. Busca la venta por nombre de cliente, corte o número de ticket.
4. Tienes 4 botones rápidos en cada venta:
   * `📄` **Ver Comprobante:** Para reimprimir o revisar el ticket original.
   * `📲` **Reenviar WhatsApp:** Si el cliente extravió el comprobante y te lo vuelve a pedir.
   * `✏️` **Editar:** Para corregir kilos, precios, medio de pago o monto recibido. Al guardar, se recalculan automáticamente las ganancias y los saldos del cliente.
   * `🗑️` **Eliminar:** Si fue una venta duplicada o cancelada.

### B. Control de Período (Año y Mes)
* Arriba en **`📊 Métricas`** dispones de los botones de acceso rápido:
  * `[ ⚡ Noviembre 2026 ]` → Filtra exclusivamente el mes en curso.
  * `[ 📆 Todo 2026 ]` → Muestra el consolidado anual de 2026.
  * `[ 🌐 Todo el Histórico ]` → Muestra toda la trayectoria del negocio.
* El indicador `📅 Período: ...` te muestra siempre qué meses y años se están visualizando.

### C. Actualización de Precios y Ofertas
1. Entra a la pestaña **`🥩 Cortes & Promos`**.
2. Si el frigorífico modifica los costos, toca el lapicito `✏️` del corte y actualiza el costo y el precio de venta.
3. Para promociones por tiempo limitado (ej: *Peceto a $20.000 hasta el domingo* o descuento por volumen), créala en el panel superior y la app te alertará cuando esté en vigencia.

---

## ETAPA 7: SINCRONIZACIÓN TOTAL CON GOOGLE SHEETS

La aplicación y tu planilla de Google Sheets funcionan de manera **bidireccional**:

1. **De la App hacia Google Sheets:**
   * Cada ticket guardado, corte editado, cliente agregado, pedido agendado o pago a Lucas se envía al instante a Google Sheets mediante la API.
   * Si necesitas actualizar la hoja `VENTAS` con todo el historial de la app, ve a **`⚙️ Ajustes`** y toca **`📤 Subir todo el histórico a Google Sheets (VENTAS)`**.
2. **De Google Sheets hacia la App:**
   * Cualquier cambio realizado directamente en la planilla (nuevos precios en `Cortes de Carne`, teléfonos en `Clientes` o movimientos en `cta cte Lucas`) es leído automáticamente por la App al abrirse o al pulsar el botón **`🔄 Sincronizar Ahora`**.

---

## 📌 RESUMEN DE RESPONSABILIDADES RÁPIDO

| Situación | Pestaña a usar | Acción a realizar |
|---|---|---|
| Cliente pide carne para el fin de semana | `📅 Pedidos` | Cargar en formulario de Preventa |
| Hay que encargar la carne de la semana | `📅 Pedidos` | Tocar "Copiar Lista WhatsApp" y enviar a Lucas |
| Llega la carne y se arma el pedido | `📅 Pedidos` | Tocar "Convertir a Venta" |
| Se pesa la carne en la balanza | `📝 Vender` | Ingresar peso real exacto y "Agregar al Ticket" |
| Cliente lleva más de un corte | `📝 Vender` | Agregar el 2do o 3er corte al mismo ticket |
| Se cobra y entrega el pedido | `📝 Vender` | Elegir medio de pago, registrar cuánto pagó y "Guardar Venta" |
| Entregar comprobante digital | Ticket Modal | Tocar "Ticket x WhatsApp" |
| Cliente consulta su saldo de cuenta corriente | `👥 Clientes` | Buscar por nombre: si está en rojo **Debe**, si está en verde **Tiene a favor** |
| Se le paga carne a Lucas | `⚙️ Ajustes` | Cargar pago en "Cuenta Corriente Proveedor" |
| Corregir un error de pesaje o cobro | `📊 Métricas` | Buscar la venta y tocar el lápiz `✏️` para editar |
| Traer datos nuevos cargados en Excel | `⚙️ Ajustes` | Tocar "🔄 Sincronizar Ahora" |
