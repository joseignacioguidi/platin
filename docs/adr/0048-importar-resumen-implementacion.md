# 0048 — Importar un resumen de tarjeta, decisiones de implementación

Fecha: 2026-11-28 · Iteración 17, fase 49 (IMP-01 a 05). Completa los ADR 0045 a 0047.

## Decisiones

- **Primero se sube, después se habla.** `POST /agent/uploads` (multipart, campo `file`, hasta 10 MB) guarda el archivo cifrado y devuelve su id. El mensaje lo lleva en `uploadId`: el agente ve "[Archivo adjunto: …, uploadId …]" y llama a `importar_resumen`. El id se suma a los conocidos de la conversación.
- **El tipo de archivo decide qué es**: PDF o imagen es un resumen; CSV o XLSX, una tenencia. Un `.xls` responde `XLS_NOT_SUPPORTED` con el pedido de guardarlo como XLSX o CSV.
- **Texto o archivo.** Si el PDF trae al menos 200 caracteres de texto (`unpdf`), al modelo de archivos va el texto con `redactStatementText`: el número de tarjeta queda en sus últimos 4 dígitos y las líneas de titular, domicilio, CUIT, DNI, email y teléfono pierden su valor. Si no (un escaneo o una foto), va el archivo. El nombre y la dirección de un escaneo no se pueden tapar: eso lo dice la pantalla de activación.
- **Qué resumen se puede importar**: el del período abierto o el de la ventana de TAR-03 (cerró por fecha, no venció y no se cerró con el total del banco). Es el mismo criterio que usa `charges` para ubicar una compra ya empezada en `PREVIOUS`. Un resumen ya cerrado con el total del banco, o más viejo, responde `STATEMENT_TOO_OLD`. Se ubica por la fecha de cierre con 3 días de margen.
- **Lo ya cargado se busca en los consumos de esa tarjeta** desde 3 días antes de la línea más vieja del resumen (las cuotas traen la fecha de la compra original).
- **Cada línea nueva o "para revisar" es un ítem `crear_movimiento`** preparado con el mismo `prepareMovement` de la fase 48: las reglas de comercio mandan sobre la categoría que sugiere el modelo (que elige entre los nombres de las categorías de la persona). Una cuota `k` de `N` es una compra ya empezada con el monto de la cuota (`amountIs: INSTALLMENT`) y, si el resumen es el de la ventana de TAR-03, va a `PREVIOUS`. Si una línea no se puede preparar (una moneda no activada), queda "para revisar" sin ítem, con el código como motivo.
- **El cierre (IMP-04)** es un ítem `cerrar_resumen` al final de la propuesta, para que se ejecute después de los consumos nuevos y la diferencia con el banco sea solo lo que no es consumo. Solo se ofrece si la suma da y el resumen todavía está abierto en platin. La categoría del ajuste es "Impuestos y comisiones" (o una parecida) si la persona la tiene; si no y hay ajustes, el ítem pide elegirla.
- **La tabla de revisión viaja con la propuesta** (`AgentProposal.review`). En la web, las filas que crean algo tienen su casilla y su categoría; la lista de abajo muestra solo lo que no está en la tabla (el cierre).
- **Los montos de los detalles van como marca `{{money:…}}`**, igual que en el texto, para que "ocultar montos" también los tape.
- **Uso.** Una importación cuenta cuando arma una propuesta (AGT-08). `AGENT_IMPORT_LIMIT_REACHED` se revisa antes de leer el archivo, para no gastar en el modelo.
- **IMP-05**: un archivo con la misma huella SHA-256 que otro cuya propuesta se confirmó no se vuelve a leer; el agente recibe qué se cargó de él.
- **Borrado del contenido**: al confirmar o cancelar la propuesta, y a las 24 horas (al usar el agente, sin cron). Desactivar el agente o empezar de cero borran los archivos.

## Dependencias nuevas

- `unpdf` (ya prevista en el ADR 0045). Es ESM y se carga con `require` en Node 24, que es el de la imagen de Docker.

## Consecuencias

- La calidad de la lectura depende del modelo de archivos y del banco; el set de evaluación con resúmenes reales anonimizados queda para vos.
- Un consumo nuevo de una sola cuota en el resumen de la ventana de TAR-03 se ubica por su fecha, como cualquier compra.
