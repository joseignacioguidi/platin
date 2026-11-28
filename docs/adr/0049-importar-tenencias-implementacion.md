# 0049 — Importar tenencias de un broker, decisiones de implementación

Fecha: 2026-11-28 · Iteración 17, fase 50 (IMP-06 a 09). Completa los ADR 0045 a 0048.

## Decisiones

- **El mapeo se reconoce sin el modelo.** No se sabe de antemano en qué fila están los encabezados (muchos reportes traen un título arriba), así que se calcula la huella (`headersFingerprint`) de cada una de las primeras 15 filas de cada hoja y se busca un mapeo guardado con alguna de ellas: primero el de la persona y después el global. Si no hay, al modelo de archivos van solo las primeras 12 filas de cada hoja y el mapeo que devuelve se guarda con la huella de su fila de encabezados.
- **El mapeo guarda la hoja** (`sheet`) además de lo que define `applyHoldingsMapping`: un Excel puede traer varias hojas.
- **"Las columnas están mal"** llama de nuevo a `importar_tenencias` con `remap: true`. El modelo arma otro mapeo, que se guarda para esa persona y le gana al global. En la web es un botón debajo de la tabla que manda ese mensaje.
- **Números de Excel.** Una celda numérica de un XLSX se pasa a texto en el formato que dice el mapeo, así `applyHoldingsMapping` lee igual las celdas numéricas y las de texto (`1.234,56`).
- **CSV**: el separador es el que mejor divide las primeras líneas (`,`, `;` o tabulación), con comillas. Se lee como UTF-8 y, si no es válido, como Windows-1252 (exportaciones viejas de Excel).
- **Qué instrumento es** (IMP-07): por ticker contra `externalId` o `symbol`, y por el tipo si la columna lo trae ("Bono", "CEDEAR", "ON", "FCI"…). Sin tipo, la moneda decide entre CEDEAR (pesos) y acción (dólares). Un FCI se busca por su nombre exacto. Dos candidatos dejan la fila "para revisar", sin ítem.
- **Qué se propone**, con las herramientas de la fase 48:
  - inversión nueva: `gestionar_cuenta` (`createPocket`) con `holding`, como el alta vinculada de INV-16. Arranca en su valor actual (ADR 0045): sin `cost`, la API toma la cantidad por el precio de hoy. Si el instrumento todavía no tiene precio, se usa como costo el valor del archivo;
  - otra cantidad: `gestionar_inversion` (`adjustment`) por la diferencia, con la nota "Diferencia con el broker" (INV-10);
  - no reconocido (IMP-08): una inversión a mano con el valor del archivo como saldo, **desmarcada**, para que la persona decida;
  - misma cantidad: nada.
- **La cuenta de las inversiones nuevas**: la que se indica o, si la persona tiene una sola, esa. Con varias, la herramienta devuelve las cuentas para que el agente pregunte, y no arma nada todavía.
- **Operaciones** (IMP-09): si el modelo dice que el archivo es un listado de compras y ventas, no se propone nada y el agente pide la tenencia.
- **Set de evaluación** en `apps/api/scripts/agent-eval/` (frases y pedidos de recomendación) con `pnpm nx run api:agent-eval`, que corre el bundle de la API en modo tarea con las mismas herramientas e instrucciones. Los archivos reales anonimizados van en `scripts/agent-eval/files/`, fuera del repositorio.

## Dependencias nuevas

- `read-excel-file` (prevista en el ADR 0045) para leer XLSX en el servidor.

## Consecuencias

- Un archivo cuyo formato cambia (otra columna, otro orden) cambia de huella y vuelve a llamar al modelo una vez.
- Una corrección de cantidad no mueve plata: si la diferencia es una compra que no se cargó, el agente lo menciona y ofrece cargarla como inversión (MOV-07).
