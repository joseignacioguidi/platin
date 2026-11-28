# 0043 — Bonos y alta coherente: decisiones de implementación

Fecha: 2026-11-28 · Iteración 16, fase 45 (INV-13 a INV-16). Completa el ADR 0042 con lo que se decidió al construirla y con lo que mostraron los paneles reales de Data912 (bajados el 28/11/2026; un recorte quedó como fixture en `apps/api/src/prices/fixtures/`).

## Lo que cambió respecto del ADR 0042

- **Las ONs no siguen la regla de los CEDEARs.** En `arg_corp` la versión en pesos termina en **O** (`PN35O`), la de dólares MEP en **D** (`PN35D`) y la de cable en **C**. El ticker sin letra no existe, así que la regla de los CEDEARs las dejaba a todas en pesos. Para las ONs la versión en pesos que se compara es el ticker con O.
- **Algunos bonos en dólares no tienen su versión en pesos con el mismo nombre.** Hay versiones en dólares con el ticker acortado (`BA7DD` es `BA37D` en MEP; `BPA7D` es `BPOA7`). Para bonos y ONs, un ticker que termina en D o en C **sin** versión en pesos para comparar está en dólares si vale menos de 1.000 cada 100 VN. Los precios en pesos de esos bonos están en las decenas de miles; los bonos en pesos que cotizan cerca de 100 (Lecaps, CER, como `T15E7` o `TZX27`) no terminan en D ni en C.
- **Tickers que pueden quedar mal** (se ven en el buscador con su moneda y no se pueden vincular a una inversión en otra moneda):
  - Bonos provinciales en pesos que terminan en D (`BA37D`, `BB37D`, `BC37D`, `SA24D`): quedan en pesos porque valen más de 1.000. Correcto con los precios de hoy.
  - Series con precios muy chicos en dólares (`TA7D` a USD 0,084, `TX28D` a USD 0,865): quedan en dólares. Parecen cotizar por unidad y no cada 100 VN; su valor podría salir 100 veces más chico. No se corrigió: son poco comunes y no hay forma de saberlo desde el panel.
  - Bonos atados al dólar que terminan en D (`TZV7D`, `TVE8D`): quedan en dólares por la misma regla. Si en realidad se pagan en pesos, se siguen a mano.
- **El histórico de bonos existe también para los tickers en dólares.** `GET /historical/bonds/AL30D` responde (a diferencia de los CEDEARs). La valuación de fin de mes de un bono en dólares usa ese histórico.
- **Las ONs no tienen histórico.** `/historical/corp/…` no existe y `/historical/bonds/PN35D` responde el error de ticker desconocido. Para una ON la valuación de fin de mes usa el último precio guardado hasta esa fecha, sin pedirlo.
- **Un panel caído no tumba el catálogo.** Data912 baja los cuatro paneles por separado. Si falla uno, el catálogo se guarda con los demás y los instrumentos del tipo que falló quedan como estaban (no se desactivan). Solo si fallan los cuatro no se guarda nada.

## Decisiones nuevas

- **Las escrituras usan el último precio guardado.** El alta con `holding` y el vínculo (`PUT /pockets/:id/holding`) valúan con el precio que ya está en `InstrumentPrice` (el del catálogo, o uno más nuevo), sin pedirle nada a una fuente: ningún pedido a un proveedor demora una escritura. Es el mismo precio que el buscador muestra al lado del instrumento.
- **El precio del catálogo cuenta como recién pedido.** Se guarda con `fetchedAt` del momento de la descarga, así que durante una hora no se vuelve a pedir.
- **Vincular siempre registra la valuación de hoy** si hay precio y no hay otra valuación de hoy o posterior, aunque el valor coincida con el saldo (queda sin movimiento de rendimiento). El alta solo la registra si el valor difiere de lo pagado, como dice el ADR 0042.
- **`initialBalance` dejó de tener valor por defecto** en `POST /accounts/:id/pockets`: hace falta saber si vino para responder `INITIAL_BALANCE_WITH_HOLDING`. Sin él, el saldo inicial sigue siendo 0.
- **Un cobro con unidades es un error de validación** (`VALIDATION_FAILED`, 400), no `PAYOUT_NOT_ALLOWED`. `PAYOUT_NOT_ALLOWED` (422) es para el origen (que no sea un bono o una ON vinculados) o el destino (que no sea el saldo de una cuenta).
- **El script de corrección corre el bundle de la API en modo tarea.** `node main.js --task=reconcile-linked-investments [--dry-run]` levanta los servicios de Nest sin el servidor HTTP y llama a `InvestmentsService.reconcileLinked`, que valúa con la misma lógica que `GET /investments`. `apps/api/scripts/reconcile-linked-investments.mjs` solo busca `main.js` y lo llama.
  - En local: `pnpm nx run api:reconcile-investments --args="--dry-run"`.
  - Contra producción, desde una máquina local (la shell de Render es paga): con `main` compilado (`pnpm nx build api`), en `apps/api`, `DATABASE_URL="<url de Neon>" node scripts/reconcile-linked-investments.mjs --dry-run`. La variable que se pasa así le gana a la del `.env`. Hay que usar la misma versión que está deployada y no guardar la URL de Neon en el `.env`.
  - El Dockerfile también copia el script a `/app/scripts/`, por si algún día se usa la shell del servicio.
  - A diferencia de las escrituras del usuario, el script sí refresca los precios viejos (usa `GET /investments` por dentro).
  - Lista cada inversión vinculada con su saldo, su valor y la diferencia. `OK` si coinciden, `NO_PRICE` si todavía no tiene precio, `VALUED_TODAY` si ya tiene una valuación de hoy (no se puede registrar otra en la misma fecha).
- **"Cobro de renta o amortización" es un modo de la hoja de "Retirar"** (`MoveSheet` con `payout`), no una hoja nueva: pide lo mismo (cuenta, monto, fecha, y los dos montos si las monedas son distintas) y no pide cantidad.
- **En una inversión automática, "Ajustar saldo" pasa a ser "Invertir más".** Abre directamente "Ingresar desde una cuenta" con la cantidad. El historial de valuaciones de una inversión automática tampoco ofrece "Actualizar valor" ni "Deshacer última actualización".
- **Color de los tipos nuevos.** Bonos usan un tono nuevo `ink` (`bg-ink`, que se invierte en modo oscuro) en `pl-stacked-bar`. ONs usan `muted`. No había más colores de la paleta libres.
- **Tests con fecha fija.** El test de PLN-06 (`plans.e2e-spec.ts`) usaba el 27/11/2026 como último día y dependía del reloj real: desde el 28/11 fallaba. Ahora fija el `ClockService`.

## Consecuencias

- Migración `20261128120000_bonds_and_payouts`: los dos valores de `InstrumentType` (antes de `OTHER`), `Transfer.payout` y la restricción `Transfer_payout_without_units`.
- **Correr el script en producción es opcional.** Sin él, las inversiones vinculadas que ya estaban cargadas muestran su valor de mercado en Inversiones desde el deploy, pero su saldo (Cuentas, patrimonio) queda desfasado hasta la primera apertura del mes siguiente: la valuación automática de fin de mes (INV-11) lo lleva al valor de mercado del último día del mes. El script solo adelanta esa corrección a hoy. Si se corre, primero con `--dry-run`.
- Otra forma de adelantarla sin el script: en cada inversión vinculada, "Pasar a manual" y volver a vincularla con el mismo instrumento y la misma cantidad (vincular la valúa a mercado ese día). No sirve si tiene correcciones de cantidad, porque "Pasar a manual" las borra.
- Si Data912 cambia la forma de los tickers, los tests con el panel guardado lo van a mostrar.
