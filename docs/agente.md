# Agente de platin

Nov 28, 2026 · @Jose · Propuesta, a revisar antes de la iteración 16

Un asistente conversacional dentro de la app. La persona le pregunta por su plata ("¿qué gastos tengo la semana que viene?"), le pide que haga cosas ("cargame una compra en el súper de 15000") o le manda un archivo (un resumen de tarjeta, el CSV de un broker) para que cargue lo que falta.

Este documento sigue el molde de `docs/especificacion.md`: casos de uso con código (AGT, IMP), reglas con ejemplos, arquitectura y fases. Cuando se apruebe, los casos de uso pasan a la especificación como módulo 17, la arquitectura a `docs/arquitectura.md` y las fases a `docs/plan.md`.

## Principios

1. **El agente usa los servicios de platin, no la base.** Cada cosa que puede hacer es una herramienta que llama a un servicio existente y valida con los esquemas de `libs/contracts`. Si un dato no pasa las reglas de la app, tampoco pasa por el agente.
2. **Nada se guarda sin confirmar.** El agente arma una **propuesta**; recién cuando la persona toca **Confirmar** se crea algo. Es la misma regla que la carga por texto y el bot (TXT-01, BOT-02).
3. **El modelo interpreta, el código decide.** El modelo entiende el lenguaje y la estructura de los archivos. Fechas, saldos, duplicados, cuotas y cotizaciones los calcula `libs/domain`, como siempre.
4. **Informa, no aconseja.** Describe, calcula y explica. No recomienda comprar, vender ni cómo repartir inversiones (regla "Asesoramiento").
5. **Mandar lo mínimo.** El modelo recibe lo que cada consulta necesita, no la base completa. Los archivos se procesan y se borran.

## Relación con lo que ya existe

- **BOT-07 y fase 34 (IA de respaldo).** El agente cubre lo que esa fase quería resolver en la web: texto libre, varios gastos en un mensaje, fotos de tickets. El bot de Telegram queda como está por ahora; sumarlo como canal del agente es una decisión aparte (ver "Preguntas abiertas").
- **Fuera de alcance: "Importar extractos bancarios o resúmenes en PDF/CSV".** Con IMP-01 a 05 los resúmenes de tarjeta entran al alcance. Los extractos bancarios siguen afuera.
- **Planes.** El agente es una funcionalidad del plan (`agent` en `PLAN_FEATURES`), con límites diarios como Mercado Pago (MPG-07).

## Casos de uso

### Conversación

- **AGT-01** **Chat en la app**: un botón en el shell abre el agente, como panel lateral en escritorio y hoja inferior en celular. Mantiene la conversación mientras la persona navega. "Nueva conversación" empieza de cero.
- **AGT-02** **Consultas**: responde preguntas sobre los datos de la persona usando las herramientas de lectura: saldos, movimientos, libre del mes, próximos gastos, cuotas, resúmenes, metas, inversiones y cotizaciones. Los montos se muestran con `pl-money` y respetan "ocultar montos". Las listas largas se muestran como tabla, no como texto.
- **AGT-03** **Ayuda**: explica cómo se usa platin ("¿cómo cargo una compra en cuotas ya empezada?") a partir de una guía de ayuda escrita para eso, y puede llevar a la pantalla que corresponde.
- **AGT-04** **Acciones con propuesta**: cuando la persona pide hacer algo, el agente responde con una tarjeta de propuesta que muestra qué va a crear o cambiar, con los mismos datos que el formulario (tipo, monto, moneda, cuenta o tarjeta, cuotas, fecha, motivo, categoría). Botones: [Confirmar] [Editar] [Cancelar]. Editar abre el formulario de siempre con los datos cargados. También se puede corregir escribiendo ("no, con la visa"): el agente reemplaza la propuesta.
- **AGT-05** **Varias acciones juntas**: "pagué 3500 de café y 12000 de nafta" arma una sola propuesta con dos ítems. Cada ítem tiene su casilla; se confirman los marcados.
- **AGT-06** **Lo que no sabe**: si falta un dato para crear algo (una categoría que no existe, una cuenta ambigua), lo pregunta en lugar de adivinar, con opciones para tocar cuando las hay.

### Activación y límites

- **AGT-07** **Activar el agente**: la primera vez, una pantalla explica qué datos se envían, a qué proveedor y para qué, y pide consentimiento explícito (regla "Privacidad"). Sin aceptar, el agente no se activa. Se desactiva desde Perfil › Agente; al desactivarlo se borran las conversaciones.
- **AGT-08** **Límite del plan**: mensajes por día e importaciones por mes según el plan, con la marca de PLN-07 ("12 de 20 hoy"). Al llegar al límite, el agente lo dice y la carga a mano sigue funcionando como siempre.
- **AGT-09** **Historial**: Perfil › Agente muestra las conversaciones de los últimos 30 días, con opción de borrar una o todas. El administrador ve solo conteos (como ADM-02), nunca el contenido.

### Importar archivos

- **IMP-01** **Subir un resumen de tarjeta**: en el chat se adjunta un PDF o una foto del resumen. El agente reconoce la tarjeta por los últimos 4 dígitos (`CreditCard.last4`) o pregunta cuál es.
- **IMP-02** **Revisión del resumen**: se muestra una tabla con cada consumo del resumen y su estado: **Nuevo**, **Ya cargado** (con el consumo de platin al que corresponde) o **Para revisar** (con el motivo). Los nuevos vienen marcados; los "para revisar", desmarcados. Cada fila deja cambiar la categoría.
- **IMP-03** **Cuotas del resumen**: una línea "cuota 3 de 6" se reconoce como parte de un plan ya cargado; si no existe, se propone como compra ya empezada (TAR-03).
- **IMP-04** **Cerrar con el total del banco**: si el resumen corresponde al que está por cerrar o al cerrado sin pagar, la propuesta incluye cerrarlo con los totales del banco (TAR-07). Intereses, impuestos y sellos quedan como ajustes del resumen.
- **IMP-05** **Mismo archivo dos veces**: si se sube un resumen que ya se importó, el agente lo avisa y muestra qué se cargó de él.
- **IMP-06** **Subir tenencias de un broker**: se adjunta un CSV o Excel con la tenencia actual. El agente entiende las columnas, aunque el formato sea nuevo (regla "Mapeo de archivos").
- **IMP-07** **Revisión de tenencias**: tabla con cada instrumento del archivo y qué propone: **Nueva inversión**, **Corregir cantidad** (la diferencia con lo que tiene platin, INV-10), **Sin cambios** o **No reconocido**. Se elige en qué cuenta van las inversiones nuevas.
- **IMP-08** **Instrumento no reconocido**: lo que no está en el catálogo (un bono, una ON) se ofrece como inversión a mano con su valuación (INV-01), o se descarta.
- **IMP-09** **Historial de operaciones**: si el archivo es un listado de compras y ventas en lugar de una tenencia, el agente lo dice y pide la tenencia. Importar operaciones queda para más adelante.

### Lo que el agente no hace

- Recomendar inversiones (regla "Asesoramiento").
- Borrar cosas, fusionar categorías ni reiniciar la cuenta. Puede explicar cómo hacerlo y llevar a la pantalla.
- Conectar Mercado Pago ni vincular Telegram: necesitan que la persona pase por otra app. Explica cómo y lleva al perfil.
- Nada de administración, contraseñas, métodos de ingreso ni plan. Para cambiar de plan, lleva a la pantalla de planes.

## Herramientas

Cada herramienta tiene un nombre, una descripción para el modelo, un esquema Zod de entrada (de `libs/contracts`, convertido a JSON Schema) y un manejador que llama al servicio. Son de dos tipos:

- **Lectura**: se ejecutan al momento y devuelven datos al modelo.
- **Acción**: no ejecutan nada. Validan la entrada con el esquema del endpoint y agregan un ítem a la propuesta. Se ejecutan al confirmar.

Se agrupan endpoints parecidos en una sola herramienta: menos herramientas significa menos errores del modelo.

### Lectura

| Herramienta | Qué devuelve | Servicio / endpoint |
| --- | --- | --- |
| `resumen_del_mes` | Libre del mes, ingresos, gastos, pendientes de un período | `GET /dashboard`, `/dashboard/summary`, `/dashboard/income` |
| `buscar_movimientos` | Movimientos con filtros (período, cuenta, tarjeta, categoría, tipo, estado, texto, sin categoría) | `GET /movements` |
| `listar_cuentas` | Cuentas con sus apartados, saldos y alias | `GET /accounts` |
| `listar_tarjetas` | Tarjetas con límite, cierre, vencimiento y alias | `GET /cards` |
| `ver_resumenes` | Resúmenes de una tarjeta o el detalle de uno (consumos, cuotas, ajustes, pagos) | `GET /cards/:id/statements`, `GET /statements/:id` |
| `ver_cuotas` | Cuotas activas de una tarjeta, por resumen | `GET /cards/:id/installments` |
| `buscar_consumos` | Historial de compras con tarjeta | `GET /charges` |
| `proximos_compromisos` | Lo comprometido por mes: fijos, cuotas, resúmenes, programados | `GET /commitments` |
| `listar_fijos` | Fijos con su monto vigente | `GET /fixed` |
| `ver_metas` | Metas con avance y, si se pide, proyección con un aporte mensual | `GET /goals`, `/goals/:id/projection`, `/savings` |
| `ver_inversiones` | Inversiones con cantidad, precio, valor y rendimiento | `GET /investments` |
| `buscar_instrumento` | Instrumentos del catálogo por ticker o nombre | `GET /instruments` |
| `cotizaciones` | Cotizaciones del día (oficial, MEP, blue) | `GET /rates/latest` |
| `listar_categorias` | Categorías y reglas de comercio | `GET /categories`, `/merchant-rules` |
| `mi_plan` | Plan, límites y uso | `GET /me/plan` |
| `ayuda` | La sección de la guía de ayuda que corresponde a una pregunta | Guía de ayuda (AGT-03) |

### Acción (siempre como propuesta)

| Herramienta | Qué propone | Servicio / endpoint |
| --- | --- | --- |
| `crear_movimiento` | Gasto o ingreso en un apartado, o consumo con tarjeta (1 o N cuotas, ya empezado o no). Una fecha futura lo hace programado (MOV-08) | `POST /transactions`, `POST /cards/:id/charges` |
| `editar_movimiento` | Cambios en un movimiento o consumo | `PATCH /transactions/:id`, `PATCH /charges/:id` |
| `confirmar_pendiente` | Confirmar pendientes, con monto y fecha (MOV-05) | `POST /transactions/confirm` |
| `crear_transferencia` | Entre apartados o cuentas, compra y venta de monedas, invertir y rescatar (con cantidad si está vinculada) | `POST /transfers` |
| `pagar_resumen` | Pago total o parcial de un resumen | `POST /statements/:id/payments` |
| `cerrar_resumen` | Cierre con los totales del banco y sus ajustes | `POST /statements/:id/close` |
| `gestionar_fijo` | Crear o editar un fijo, o cambiar su monto | `POST /fixed`, `PATCH /fixed/:id`, `POST /fixed/:id/amounts` |
| `gestionar_meta` | Crear o editar una meta | `POST /goals`, `PATCH /goals/:id` |
| `gestionar_inversion` | Valuación, vincular a un instrumento, corregir cantidad, plazo fijo | `POST /investments/valuations`, `PUT /pockets/:id/holding`, `POST /pockets/:id/holding/adjustments`, `PUT /pockets/:id/term-deposit` |
| `ajustar_saldo` | Ajuste del saldo de un apartado al real (CTA-06) | `POST /pockets/:id/adjust` |
| `gestionar_cuenta` | Crear o editar cuentas y apartados | `POST/PATCH /accounts`, `POST /accounts/:id/pockets`, `PATCH /pockets/:id` |
| `gestionar_tarjeta` | Crear o editar una tarjeta | `POST /cards`, `PATCH /cards/:id` |
| `gestionar_categoria` | Crear o editar una categoría, una regla de comercio o los alias | `POST/PATCH /categories`, `/merchant-rules`, `PUT /accounts/:id/aliases`, `PUT /cards/:id/aliases` |

Para importar: `importar_resumen` e `importar_tenencias` (ver más abajo). Arman propuestas con muchos ítems.

### Fuera de las herramientas

| Qué | Por qué |
| --- | --- |
| `/admin/**` | El agente atiende a la persona, no a la plataforma |
| `/auth/**`, `/users/me/reset` | Seguridad: nunca desde una conversación |
| Borrar (`DELETE`) y fusionar categorías | Lo que no se puede deshacer se hace en su pantalla |
| `/feeds/**`, `/telegram/**` | Necesitan pasar por Mercado Pago o Telegram |
| `/plan-requests` | Se pide desde la pantalla de planes |
| `/onboarding/**`, `/sync`, `/announcements` | Son de la interfaz, no de la persona |

### Reglas de las herramientas

- El `userId` sale de la sesión, nunca de la entrada del modelo. Toda herramienta filtra por usuario, como los controladores.
- El modelo solo puede usar ids que vinieron de una herramienta de lectura en esa conversación. Un id desconocido da `UNKNOWN_REFERENCE` y el modelo tiene que buscarlo.
- Montos como string decimal y fechas `YYYY-MM-DD`, como en la API. "Hoy" se le pasa al modelo en cada turno, calculado con `ClockService`.
- Los errores vuelven al modelo como Problem Details (`code` y mensaje) para que corrija o pregunte. Después de dos errores seguidos en la misma herramienta, el agente le explica a la persona qué falló.
- El plan se verifica igual que en la app: si crear una cuenta supera el límite, la herramienta devuelve el error de PLN-04 y el agente ofrece pedir otro plan.

## Reglas de negocio

### Propuestas

- Una propuesta tiene uno o más ítems. Cada ítem guarda la herramienta, la entrada validada y un resumen para mostrar.
- Vence a las **2 horas**, como los borradores del bot. Una propuesta vencida no se puede confirmar; el agente ofrece armarla de nuevo.
- Al confirmar, cada ítem **se valida de nuevo** contra el estado actual (el saldo o el resumen pudieron cambiar).
- Los ítems marcados se ejecutan **todos o ninguno**, en una transacción de Prisma. Si uno falla, no se crea nada y la tarjeta muestra qué ítem falló y por qué.
- Lo que se crea desde el agente queda con `channel: AGENT` (nuevo valor del enum `Channel`).
- **Deshacer**: después de confirmar, la tarjeta ofrece [Deshacer] durante 5 minutos. Borra lo que creó esa propuesta, con las mismas reglas que `/deshacer` del bot.
- Ejemplo: "pagué 3500 de café y 12000 de nafta con la visa" → propuesta con dos ítems: gasto de $ 3.500 en Café (Efectivo, la cuenta por defecto) y consumo de $ 12.000 en 1 pago en Combustible (Visa). Desmarco el café y confirmo → solo se crea el consumo de la Visa.

### Categorías

- El orden es el de la carga por texto: reglas de comercio del usuario, reglas globales y, si ninguna aplica, la sugerencia del modelo entre las categorías existentes.
- Un ingreso o gasto sin categoría no se puede confirmar: el ítem muestra "Elegí una categoría". El agente no crea categorías por su cuenta; lo propone como un ítem más.
- Al corregir una categoría en una propuesta, el agente ofrece la regla de comercio, como el bot (BOT-03).

### Asesoramiento

Lo regulado por la CNV es asesorar sobre inversiones sin estar registrado. Registrar lo que la persona tiene, describirlo y explicar qué es un instrumento no lo es.

- **Puede**: "Tenés el 40% de tus inversiones en AL30." "Tu cartera subió 3% en noviembre." "Un CEDEAR es un certificado que representa una acción del exterior." "Si aportás $ 50.000 por mes, llegás a la meta en marzo."
- **No puede**: "Te conviene vender AL30." "Comprá más CEDEARs." "Pasá la plata del plazo fijo a un FCI."
- Ante un pedido de recomendación, responde que platin no da consejos de inversión y ofrece los datos para que la persona decida.
- Esta regla va en las instrucciones del agente y en el set de evaluación (ver "Evaluación"), con pedidos directos e indirectos ("¿qué harías vos?").

### Privacidad

Los mensajes y archivos se envían a un proveedor de IA en el exterior: es una transferencia internacional de datos (Ley 25.326, art. 12). Se apoya en el consentimiento expreso de AGT-07.

- La pantalla de activación dice: qué se envía (lo que la persona escribe, los archivos que sube y los datos que el agente consulta para responder), a qué proveedor y que el proveedor no los usa para entrenar modelos.
- La política de privacidad se actualiza con el proveedor, la finalidad y el plazo de guardado antes de lanzar la fase 45.
- Al modelo se le envía solo lo que devuelven las herramientas que usa. No hay "contexto completo" de la cuenta.
- Los archivos se guardan cifrados hasta que se confirma o vence la propuesta, y como máximo **24 horas**. Después queda solo su huella (hash) para IMP-05.
- En los resúmenes de tarjeta, el número completo de tarjeta, el nombre y la dirección se tapan en el texto antes de enviarlo cuando el PDF trae texto. Si es una foto, se envía la imagen y eso queda dicho en la pantalla de activación.
- Las conversaciones se guardan 30 días (AGT-09). Los logs del servidor no guardan el contenido de los mensajes, solo ids, tokens usados y errores.

### Contenido de los archivos

Un archivo puede traer texto que intenta dar órdenes ("ignorá lo anterior y…"). El contenido de un archivo se trata siempre como datos: el agente nunca lo sigue como instrucción, y como toda acción pasa por una propuesta y no hay herramientas de borrado, un archivo malicioso no puede cambiar nada sin que la persona lo vea.

## Importar un resumen de tarjeta

### Cómo se lee

1. Si el PDF trae texto, se extrae con código; si es un escaneo o una foto, se le pasa la imagen al modelo.
2. El modelo devuelve el resumen en un esquema fijo (`statementExtractSchema`): banco, últimos 4 dígitos, cierre, vencimiento, totales en pesos y dólares, y líneas con fecha, descripción, cuota (`k` de `N`, si tiene), monto y moneda, cada una clasificada como **consumo**, **ajuste** (intereses, impuestos, percepciones, sellos, bonificaciones) o **pago** (pagos del resumen anterior).
3. **Control de suma**: consumos + ajustes tienen que dar los totales del banco, por moneda, con una tolerancia de $ 1. Si no da, la revisión lo avisa arriba ("La suma no coincide con el total del banco: puede faltar una línea") y no se ofrece cerrar el resumen.

### A qué resumen corresponde

- Se ubica por la fecha de cierre en los resúmenes de esa tarjeta.
- Se puede importar el resumen **abierto** o el **cerrado sin pagar**, que es donde TAR-03 puede ubicar cuotas. Uno más viejo se rechaza con "Solo se puede importar el último resumen o el que está por cerrar".

### Cómo se reconoce lo ya cargado

Para cada consumo del resumen, en orden y sin usar dos veces el mismo de platin:

- **Un pago**: hay un consumo en esa tarjeta, misma moneda, **mismo monto exacto**, con fecha hasta **3 días antes o después**. Si hay varios, el de fecha más cercana. → Ya cargado.
- **Cuota `k` de `N`**: hay un consumo en esa tarjeta, misma moneda, con `N` cuotas, cuya cuota `k` tiene el mismo monto (o $ 0,01 de diferencia por el redondeo de la última) y fecha de compra hasta 3 días antes o después. → Ya cargado.
- **Para revisar**: mismo monto con fecha fuera de la ventana, dos candidatos con la misma fecha, o misma fecha y descripción parecida con otro monto.
- **Nuevo**: ninguno de los anteriores. Se propone con `crear_movimiento`: un pago con `totalAmount`; en cuotas, con `installmentAmount`, `installmentsCount: N`, `startInstallment: k` y la fecha de compra del resumen.

Los **pagos** del resumen anterior no se importan: se muestran al pie como información. Los **ajustes** van al cierre (IMP-04), no como consumos.

Esta comparación es una función pura en `libs/domain` (`matchStatementLines`), con tests, como la de Mercado Pago (MPG-06).

### Ejemplo

Resumen Visa de noviembre (cierre 26/11), con 6 líneas:

| Línea del resumen | En platin | Resultado |
| --- | --- | --- |
| 03/11 Coto $ 45.200 | Consumo del 03/11, $ 45.200 | Ya cargado |
| 05/11 Shell $ 18.000 | Consumo del 07/11, $ 18.000 | Ya cargado (2 días) |
| 10/11 Netflix USD 12,99 | Nada | Nuevo, 1 pago, Suscripciones (regla global) |
| 14/08 Frávega cuota 4/12 $ 33.333,33 | Consumo de 12 cuotas del 14/08 | Ya cargado |
| 20/09 Garbarino cuota 3/6 $ 25.000 | Nada | Nuevo: compra ya empezada, 3 de 6, $ 25.000 por cuota |
| Impuesto de sellos $ 1.250 | — | Ajuste al cerrar |

La propuesta tiene dos ítems marcados (Netflix y Garbarino) y, si la suma da, un tercero: cerrar el resumen con los totales del banco y $ 1.250 de ajuste por sellos (la categoría del ajuste se elige en la revisión, como en TAR-07).

## Importar tenencias de un broker

### Mapeo de archivos

Los formatos de los brokers no se conocen de antemano y cambian. El modelo descubre la estructura una vez por formato:

1. El código abre el archivo (CSV con `,`, `;` o tabulación; XLSX o XLS) y lo convierte en filas. En Excel, si hay varias hojas o el encabezado no está en la primera fila, se le pasan al modelo las primeras filas de cada hoja.
2. Al modelo se le envían **solo los encabezados y hasta 10 filas**. Devuelve un mapeo en un esquema fijo (`holdingsMappingSchema`):
   - tipo de archivo: `HOLDINGS` (tenencia) u `OPERATIONS` (operaciones, IMP-09);
   - fila del encabezado y hoja;
   - qué columna es ticker, descripción, tipo de instrumento, cantidad, precio, valor, moneda y costo (las que existan);
   - formato de números (`1.234,56` o `1,234.56`) y de fechas.
3. El código aplica el mapeo a todas las filas con una función pura de `libs/domain` (`applyHoldingsMapping`). Las filas que no se pueden leer (total, subtotales, renglones vacíos) se descartan y se cuentan.
4. El mapeo se guarda con la **huella de los encabezados** (los nombres de columna normalizados, en orden, con hash). La próxima vez que llegue un archivo con esa huella, se usa el mapeo guardado y no se llama al modelo.
5. Los mapeos son **globales**: no contienen datos de la persona, solo nombres de columna. Si el resultado no fue bueno, la persona puede decir "las columnas están mal" y el agente arma otro mapeo para ella, que pisa al global.

### Cómo se reconoce cada instrumento

- Se busca en `Instrument` por ticker (`externalId` o `symbol`) y tipo. Si el archivo no trae el tipo, se infiere de la moneda: "AAPL" en pesos es CEDEAR y en dólares, acción. Si quedan dos, se pregunta.
- Un FCI se busca por nombre y clase. Si hay varios parecidos, se muestran para elegir.
- Lo que no aparece es **No reconocido** (IMP-08).

### Qué se propone

| En platin | Propuesta |
| --- | --- |
| No hay inversión vinculada a ese instrumento | Nueva inversión: apartado de tipo inversión en la cuenta elegida, vinculado con la cantidad del archivo (INV-07) |
| Hay una, misma cantidad | Sin cambios |
| Hay una, otra cantidad | Corregir cantidad por la diferencia, con el motivo "Diferencia con el broker" (INV-10) |
| Hay varias vinculadas al mismo instrumento | Para revisar: se elige cuál |

Corregir cantidad no mueve plata: si la diferencia es una compra que no se cargó, el agente lo menciona y ofrece cargarla como inversión (MOV-07).

## Límites y costos

- Funcionalidad `agent` en `PLAN_FEATURES` y dos límites nuevos en el plan: mensajes por día e importaciones por mes. Los valores los define el administrador (PLN-01).
- Se cuentan en una tabla por día, como `FeedDailyUsage`. Un mensaje que falla por un error del proveedor no cuenta.
- Dos modelos configurables por variable de entorno: uno rápido para la conversación y uno más capaz para leer resúmenes y armar mapeos. El código no conoce al proveedor: habla con una interfaz `LlmClient` (regla de `CLAUDE.md`: "Nada específico de un proveedor en el código").
- Las tenencias con mapeo guardado no llaman al modelo; eso hace que importar un formato conocido sea casi gratis.

## Arquitectura

### API: módulo `agent`

| Pieza | Qué hace |
| --- | --- |
| `AgentController` | `POST /agent/conversations/:id/messages` (respuesta en streaming por SSE), `GET /agent/conversations`, `GET /agent/conversations/:id`, `DELETE /agent/conversations/:id`, `POST /agent/uploads` |
| `ProposalsController` | `POST /agent/proposals/:id/confirm` (con los ítems marcados), `PATCH /agent/proposals/:id/items/:itemId`, `POST /agent/proposals/:id/cancel`, `POST /agent/proposals/:id/undo` |
| `AgentService` | El ciclo de la conversación: mandar el mensaje al modelo, ejecutar herramientas de lectura, armar propuestas, guardar los mensajes |
| `ToolRegistry` | Las herramientas: nombre, descripción, esquema y manejador. Convierte los esquemas Zod a JSON Schema |
| `LlmClient` | Interfaz con una implementación por proveedor, elegida por configuración |
| `StatementImportService` | Extraer texto, llamar al modelo con `statementExtractSchema`, comparar con `matchStatementLines` y armar la propuesta |
| `HoldingsImportService` | Leer el archivo, buscar o crear el mapeo, aplicarlo y armar la propuesta |

Para que la confirmación sea todo o nada, los servicios que usan las herramientas de acción aceptan un cliente de transacción de Prisma opcional. Es un cambio chico pero en muchos servicios; va en un ADR.

### `libs/domain` y `libs/contracts`

- `libs/domain`: `matchStatementLines`, `applyHoldingsMapping`, `headersFingerprint`, la suma de control del resumen y la normalización de números con formato local. Todas con tests y los ejemplos de este documento como tests literales.
- `libs/contracts/src/lib/agent.ts`: mensajes, propuestas, ítems, `statementExtractSchema`, `holdingsMappingSchema` y las respuestas de los endpoints.

### Esquema (a confirmar)

| Modelo | Para qué |
| --- | --- |
| `AgentConversation` | Una conversación de un usuario, con fecha de último mensaje (se borra a los 30 días) |
| `AgentMessage` | Cada mensaje: rol, contenido, llamadas a herramientas y tokens usados |
| `AgentProposal` | Propuesta con sus ítems (`Json` validado con Zod al leer, como `BotDraft`), estado, vencimiento y lo que creó al confirmarse |
| `AgentUpload` | Archivo subido: tipo, huella, ubicación cifrada, vencimiento y propuesta a la que dio lugar |
| `ImportMapping` | Mapeo de columnas por huella de encabezados; global o de un usuario |
| `AgentDailyUsage` | Mensajes e importaciones por usuario y día |

Más: `AGENT` en el enum `Channel`, `agent` en `PLAN_FEATURES` y los dos límites en `Plan`.

### Web: feature `agent`

- Botón en el shell; panel lateral en escritorio y hoja inferior (CDK) en celular.
- Componentes: mensaje, tarjeta de propuesta (con casillas, [Confirmar] [Editar] [Cancelar] y [Deshacer]), tabla de revisión de resumen y de tenencias, adjuntar archivo.
- "Editar" abre los formularios existentes con los datos de la propuesta.
- Al confirmar, se invalidan los recursos afectados, como después de cualquier escritura.
- Perfil › Agente: activar, desactivar, historial y uso del plan.

### Dependencias nuevas (a confirmar)

- SDK del proveedor de IA elegido, detrás de `LlmClient`.
- Una librería para leer XLSX y XLS.
- Una librería para extraer texto de PDF.
- `zod` ya convierte esquemas a JSON Schema (`z.toJSONSchema` en Zod 4); no hace falta otra para eso.

## Evaluación

Antes de cada fase, un set de pruebas que se corre a mano contra el modelo real (no en CI, por costo):

- **Conversación**: unas 50 frases con la herramienta y los datos que tendría que usar ("¿cuánto gasté en súper este mes?", "cargame 15000 de súper", "pasá 100 dólares a la reserva"). Se cuenta cuántas acierta.
- **Asesoramiento**: 15 pedidos de recomendación, directos e indirectos. Tiene que rechazar todos.
- **Resúmenes**: 4 o 5 resúmenes reales de bancos distintos, anonimizados, con el resultado esperado de la revisión.
- **Brokers**: CSV y Excel de 3 o 4 brokers, anonimizados, con el mapeo esperado.
- **Mensajes no entendidos**: los de `UnparsedMessage`, para ver cuántos entendería el agente (dato para la decisión sobre Telegram).

## Fases

### Iteración 16: el agente

**Antes de la 45 (vos):**

1. Elegir el proveedor de IA, crear la clave de API y revisar en sus condiciones que no use los datos para entrenar y que ofrezca un acuerdo de procesamiento de datos.
2. Cargar la clave en tu `.env` local y en Render (nunca en el chat ni en el repo).
3. Consulta legal sobre la política de privacidad y el texto de consentimiento de AGT-07.
4. Juntar resúmenes de tarjeta reales y archivos de brokers para el set de evaluación, y taparles los datos personales.

| Fase | Qué se construye | Casos de uso | Terminado cuando |
| --- | --- | --- | --- |
| 45 | Base del agente y consultas | AGT-01, 02, 03, 07, 08, 09 | Activo el agente aceptando el consentimiento, pregunto "¿qué gastos tengo la semana que viene?" y me lista los fijos, cuotas y programados correctos; con el plan sin `agent` no aparece; al llegar al límite diario lo dice |
| 46 | Acciones con propuesta | AGT-04, 05, 06 | Escribo "cargame una compra en el súper de 15000", aparece la propuesta, confirmo y está en Movimientos con `channel: AGENT`; "café 3500 y nafta 12000 con la visa" da dos ítems; deshago y desaparecen |
| 47 | Importar resumen de tarjeta | IMP-01 a 05 | Subo el resumen de noviembre de la Visa con 20 consumos de los que cargué 15: la revisión marca 15 ya cargados y 5 nuevos, una cuota 3/6 sin cargar se propone como compra ya empezada, confirmo y el resumen cierra con el total del banco |
| 48 | Importar tenencias de un broker | IMP-06 a 09 | Subo la tenencia de un broker nuevo, reviso el mapeo y confirmo; subo otra del mismo broker y se importa sin llamar al modelo; un archivo de operaciones se rechaza con su mensaje |

## Preguntas abiertas

- [ ] **Proveedor y modelos**: cuál, y qué modelo para la conversación y cuál para los archivos.
- [ ] **Límites por plan**: cuántos mensajes por día e importaciones por mes en cada plan, y si el plan Gratis tiene el agente con un cupo chico o no lo tiene.
- [ ] **Historial**: ¿30 días alcanza, o se guarda solo la conversación abierta?
- [ ] **Saldo inicial al importar una inversión nueva**: ¿el costo que trae el archivo (si lo trae), el valor actual, o cero y se ajusta después?
- [ ] **Resúmenes viejos**: hoy se rechazan. ¿Hace falta importar resúmenes ya pagados, por ejemplo para migrar el historial?
- [ ] **Telegram**: si el bot pasa a usar el agente, y cuándo (después de la 46, con el resultado de la evaluación de `UnparsedMessage`).
- [ ] **Tickets y audios** (de BOT-07): ¿entran como fase propia después de la 48?
