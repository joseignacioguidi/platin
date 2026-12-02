# platin — Arquitectura

Oct 23, 2026 · @Jose

Cómo se construye platin ("Tu plata, más clara."): las decisiones técnicas que implementan la [especificación funcional](https://claude.ai/artifact/QfQnXa1fhMndVJKuFPGbPY) y los mockups acordados.

## Resumen de decisiones

TypeScript de punta a punta en un monorepo Nx: Angular en Vercel, NestJS en Render y Postgres en Neon, con la lógica de dinero y los contratos de la API compartidos entre front y back.

| Tema | Decisión | Por qué |
| --- | --- | --- |
| Monorepo | Nx + pnpm | Soporte nativo de Angular y Nest; límites entre librerías verificados por lint |
| Backend | NestJS con módulos por dominio | Estructura predecible para Claude Code |
| ORM | Prisma con migraciones versionadas | Esquema legible y migraciones revisables |
| Contratos | Esquemas Zod en una librería compartida | Una sola validación para el formulario y para la API |
| Lógica de dominio | Funciones puras en `libs/domain` | Cuotas, ciclos de tarjeta y metas testeables sin base de datos |
| Dinero | `numeric` en la base, string en el JSON, decimal.js en el código | Sin errores de redondeo de `float` |
| Frontend | Angular standalone, signals, control flow nuevo | La forma actual de escribir Angular |
| Estilos | Tailwind con los tokens de la paleta + Angular CDK | Identidad propia sin pelear con una librería de componentes |
| Íconos | Lucide | Mismo trazo redondeado que los mockups |
| Landing | Rutas públicas prerenderizadas por la misma app | Un solo deploy y una sola identidad |
| Auth | JWT de acceso en memoria + refresh token en cookie httpOnly | Sesión persistente sin exponer tokens a JavaScript |
| Origen único | Vercel reenvía `/api/*` a Render | La cookie queda en el mismo dominio que la app |
| Fijos | Se generan al abrir la app, de forma idempotente | El backend gratuito se duerme y no se puede depender de un cron |
| Idioma | Código en inglés, interfaz y documentación en español | Convención estándar; la UI le habla al usuario |

## Monorepo

Dos apps y tres librerías. Las reglas de importación se hacen cumplir con tags de Nx y la regla de lint `@nx/enforce-module-boundaries`, así que un import prohibido rompe el CI.

_Diagrama: apps/web importa libs/web-ui, libs/contracts y libs/domain; apps/api importa libs/contracts y libs/domain; libs/contracts y libs/web-ui solo importan libs/domain; libs/domain no importa nada del monorepo._

`apps/web` también importa `libs/domain` directamente (por ejemplo, para previsualizar el reparto de cuotas en el formulario). `libs/web-ui` solo puede importar `libs/domain` para formatear montos.

```
platin/
├── apps/
│   ├── web/            # Angular: landing pública + app en /app
│   └── api/            # NestJS: API REST en /api/v1
│       └── prisma/     # schema.prisma, migraciones, seed
├── libs/
│   ├── domain/         # enums, Money, reglas de negocio (funciones puras)
│   ├── contracts/      # esquemas Zod + tipos inferidos de la API
│   └── web-ui/         # componentes base de Angular
├── docs/               # especificación, arquitectura, plan, ADRs
├── CLAUDE.md
└── nx.json, pnpm-workspace.yaml, package.json
```

| Proyecto | Tags de Nx | Puede importar |
| --- | --- | --- |
| apps/web | `scope:web`, `type:app` | web-ui, contracts, domain |
| apps/api | `scope:api`, `type:app` | contracts, domain |
| libs/web-ui | `scope:web`, `type:ui` | domain |
| libs/contracts | `scope:shared`, `type:contracts` | domain |
| libs/domain | `scope:shared`, `type:domain` | nada del monorepo |

## Modelo de datos

El esquema tiene 19 tablas (iteración 2: cuentas con apartados); toda tabla de primer nivel lleva `userId` y sus índices empiezan por él; las tablas hijas (cuotas, valuaciones, montos de fijos) se acceden siempre a través de su padre. Los saldos, totales de resumen y compromisos no se guardan: se calculan.

Reglas del esquema:

- Montos `Decimal @db.Decimal(18, 2)`, cotizaciones `Decimal @db.Decimal(18, 6)`. Nunca `Float`.
- Fechas sin hora como `@db.Date`. Un "período" es el primer día del mes (`2026-10-01`).
- Montos siempre positivos; el signo lo da el tipo (ingreso, gasto, transferencia).
- Borrado lógico (`archivedAt`) para cuentas, tarjetas, categorías y posiciones: el histórico nunca pierde referencias.
- Prisma 7: generador `prisma-client` con `output` explícito, adaptador `@prisma/adapter-pg` y `prisma.config.ts` en `apps/api` ([guía de migración](https://www.prisma.io/docs/v6/orm/more/upgrades/to-v7)).

```prisma
generator client {
  provider     = "prisma-client"
  output       = "../src/generated/prisma"
  moduleFormat = "cjs"   // ADR 0001
}

datasource db {
  provider = "postgresql"
}

// ---------- Enums ----------
enum Currency        { ARS USD }
enum RateType        { OFICIAL MEP BLUE }
enum AccountKind     { BANK WALLET CASH BROKER }
enum PocketKind      { AVAILABLE SAVINGS INVESTMENT }
enum InstrumentType  { CEDEAR STOCK MUTUAL_FUND TERM_DEPOSIT CRYPTO OTHER }  // MUTUAL_FUND incluye Superfondos
enum CategoryKind    { INCOME EXPENSE }
enum TxType          { INCOME EXPENSE ADJUSTMENT YIELD }
enum TxStatus        { PENDING CONFIRMED }
enum TxOrigin        { MANUAL FIXED ADJUSTMENT VALUATION }
enum StatementStatus { OPEN CLOSED PARTIALLY_PAID PAID }
enum FixedKind       { INCOME EXPENSE }
enum GoalStatus      { ACTIVE ACHIEVED CANCELLED }

// ---------- Usuario y sesión ----------
model User {
  id            String   @id @default(uuid()) @db.Uuid
  email         String   @unique
  passwordHash  String
  name          String?
  baseCurrency  Currency @default(ARS)
  valuationRate RateType @default(MEP)
  lastSyncedAt  DateTime?
  createdAt     DateTime @default(now())
  updatedAt     DateTime @updatedAt
}

model RefreshToken {
  id        String    @id @default(uuid()) @db.Uuid
  userId    String    @db.Uuid
  tokenHash String    @unique
  family    String    @db.Uuid
  expiresAt DateTime
  revokedAt DateTime?
  createdAt DateTime  @default(now())
  @@index([userId])
  @@index([family])
}

// ---------- Cuentas y apartados ----------
// La institución o el lugar: Mercado Pago, Santander, efectivo, un broker.
model Account {
  id         String      @id @default(uuid()) @db.Uuid
  userId     String      @db.Uuid
  name       String
  kind       AccountKind
  color      String?     // nombre de token de diseño
  sortOrder  Int         @default(0)
  archivedAt DateTime?
  createdAt  DateTime    @default(now())
  @@unique([userId, name])
  @@index([userId])
}

// Plata separada dentro de una cuenta, con una sola moneda.
model Pocket {
  id                String          @id @default(uuid()) @db.Uuid
  userId            String          @db.Uuid    // denormalizado para filtrar sin join
  accountId         String          @db.Uuid
  name              String          // "Disponible", "Auto", "CEDEARs"
  kind              PocketKind
  currency          Currency
  instrument        InstrumentType? // solo si kind = INVESTMENT (check constraint)
  initialBalance    Decimal         @default(0) @db.Decimal(18, 2)
  includeInNetWorth Boolean         @default(true)
  sortOrder         Int             @default(0)
  archivedAt        DateTime?
  createdAt         DateTime        @default(now())
  @@unique([accountId, name, currency])
  @@index([userId])
}

// Valor de un apartado de inversión cargado a mano; genera un movimiento YIELD.
model PocketValuation {
  id            String   @id @default(uuid()) @db.Uuid
  pocketId      String   @db.Uuid
  date          DateTime @db.Date
  value         Decimal  @db.Decimal(18, 2)
  transactionId String?  @unique @db.Uuid  // el YIELD que generó (null si la diferencia fue 0)
  createdAt     DateTime @default(now())
  @@unique([pocketId, date])
}

model Category {
  id         String       @id @default(uuid()) @db.Uuid
  userId     String       @db.Uuid
  name       String
  kind       CategoryKind
  icon       String       // nombre de ícono de Lucide
  color      String       // nombre de token de diseño
  parentId   String?      @db.Uuid
  systemKey  String?      // "ADJUSTMENT" | "YIELD": no editable ni archivable
  archivedAt DateTime?
  @@unique([userId, kind, name])
  @@unique([userId, systemKey])
}

// ---------- Movimientos y transferencias ----------
model Transaction {
  id          String    @id @default(uuid()) @db.Uuid
  userId      String    @db.Uuid
  pocketId    String    @db.Uuid
  categoryId  String?   @db.Uuid
  type        TxType
  status      TxStatus  @default(CONFIRMED)
  origin      TxOrigin  @default(MANUAL)
  amount      Decimal   @db.Decimal(18, 2)  // con signo solo para ADJUSTMENT y YIELD (ADR 0004)
  currency    Currency                       // = moneda del apartado
  rateToBase  Decimal   @db.Decimal(18, 6)
  baseAmount  Decimal   @db.Decimal(18, 2)
  date        DateTime  @db.Date
  description String?
  fixedId     String?   @db.Uuid
  fixedPeriod DateTime? @db.Date
  createdAt   DateTime  @default(now())
  updatedAt   DateTime  @updatedAt
  @@unique([fixedId, fixedPeriod])
  @@index([userId, date])
  @@index([pocketId, date])
}

// Mueve plata entre apartados (apartar, invertir, rescatar, entre cuentas, comprar
// dólares) o paga un resumen: exactamente un destino (check constraint en SQL).
model Transfer {
  id           String   @id @default(uuid()) @db.Uuid
  userId       String   @db.Uuid
  fromPocketId String   @db.Uuid
  toPocketId   String?  @db.Uuid
  statementId  String?  @db.Uuid
  amountOut    Decimal  @db.Decimal(18, 2)  // moneda del apartado origen
  amountIn     Decimal  @db.Decimal(18, 2)  // moneda del destino
  currencyIn   Currency
  date         DateTime @db.Date
  description  String?
  createdAt    DateTime @default(now())
  @@index([userId, date])
  @@index([fromPocketId])
  @@index([toPocketId])
}

// ---------- Tarjetas ----------
model CreditCard {
  id                     String    @id @default(uuid()) @db.Uuid
  userId                 String    @db.Uuid
  name                   String
  issuer                 String?
  last4                  String?   @db.Char(4)
  creditLimit            Decimal?  @db.Decimal(18, 2)
  closingDay             Int
  dueDay                 Int
  defaultPaymentPocketId String?   @db.Uuid
  archivedAt             DateTime?
  createdAt              DateTime  @default(now())
  @@index([userId])
}

// CardStatement, CardCharge, Installment y StatementAdjustment: sin cambios.

// ---------- Fijos ----------
model FixedItem {
  id                  String    @id @default(uuid()) @db.Uuid
  userId              String    @db.Uuid
  kind                FixedKind
  name                String
  categoryId          String    @db.Uuid
  pocketId            String?   @db.Uuid   // uno de los dos (check constraint)
  cardId              String?   @db.Uuid
  currency            Currency
  intervalMonths      Int       @default(1)
  dayOfMonth          Int
  startPeriod         DateTime  @db.Date
  endPeriod           DateTime? @db.Date
  pausedAt            DateTime?
  lastGeneratedPeriod DateTime? @db.Date
  @@index([userId])
}

// FixedAmount: sin cambios.

// ---------- Metas ----------
model Goal {
  id           String     @id @default(uuid()) @db.Uuid
  userId       String     @db.Uuid
  name         String
  targetAmount Decimal    @db.Decimal(18, 2)
  currency     Currency
  targetPeriod DateTime   @db.Date
  status       GoalStatus @default(ACTIVE)
  createdAt    DateTime   @default(now())
  @@index([userId])
}

// Los apartados que miden la meta. GoalContribution se elimina: para repartir
// plata entre metas se crea un apartado por meta.
model GoalPocket {
  goalId   String @db.Uuid
  pocketId String @db.Uuid
  @@id([goalId, pocketId])
}

// ExchangeRate: sin cambios. Budget (segunda tanda): sin cambios.
```

Las relaciones (`@relation`) se omiten arriba para que el esquema se lea de un vistazo; en el archivo real cada `xxxId` lleva su relación con `onDelete: Restrict`, salvo `Installment`, `StatementAdjustment`, `FixedAmount`, `GoalPocket` y `PocketValuation`, que se borran en cascada con su padre.

Saldo de un apartado = saldo inicial + ingresos confirmados − gastos confirmados ± ajustes ± rendimientos − transferencias que salen + transferencias que entran. El saldo de una cuenta es la suma de sus apartados por moneda. Se calcula con una consulta agregada por apartado; si con el tiempo se vuelve lenta, se agrega una tabla de saldos materializados.

### Reinicio de la base (iteración 2)

No se migran los datos del MVP. Se borran las migraciones de `apps/api/prisma/migrations`, se genera una única migración inicial con el esquema nuevo (incluidas las check constraints de `Transfer`, `Pocket` y `FixedItem` escritas en SQL) y se resetea la base de Neon. Al registrarse, un usuario recibe las categorías sugeridas, las de sistema (Ajustes y Rendimientos) y una cuenta "Efectivo" con su apartado "Disponible" en pesos.

### Iteración 4: monedas, preferencias y tarjetas

Cambios de esquema, con una migración normal (sin reiniciar la base):

```prisma
enum Currency { ARS USD EUR BRL CLP UYU }

// En User:
//   currencies  Currency[] @default([ARS, USD])   // monedas activadas (MON-01)
//   preferences Json       @default("{}")         // { homeShortcuts: string[] } validado con Zod (DAS-04)

// En ExchangeRate: se agrega la moneda y cambia la clave única.
//   currency Currency @default(USD)               // ARS por 1 unidad de esta moneda
//   @@unique([date, currency, type])              // reemplaza a @@unique([date, type])
```

Check constraints en SQL, dentro de la migración: `CardCharge.currency`, `Installment.currency`, `StatementAdjustment.currency` y la moneda de un `FixedItem` con `cardId` solo pueden ser `ARS` o `USD` (MON-05).

Otras decisiones:

- `libs/domain`: `convert(money, to, rates)` generalizado para cualquier par, cruzando por el peso; `CardCurrency` como subtipo de `Currency`. Los totales por moneda pasan de dos campos fijos a una lista `{ currency, amount }[]` en los contratos.
- `libs/contracts`: `currencySchema` con las seis monedas y `cardCurrencySchema` con dos. Los requests validan además que la moneda esté activada para el usuario (en el servicio, porque depende del usuario).
- Consumo con valor de cuota: `createChargeRequestSchema` acepta exactamente uno de `totalAmount` o `installmentAmount`; el servicio calcula el total (cuota × cantidad) y no se guarda nada nuevo.
- Fijos en tarjeta: `POST /sync` crea un `CardCharge` de un pago por período (usando `fixedId` y `fixedPeriod`, que ya existen con su restricción única) en lugar de un pendiente.

| Método y ruta | Caso de uso |
| --- | --- |
| `PATCH /users/me` con `currencies` y `preferences.homeShortcuts` | MON-01, MON-04 (rechaza con `CURRENCY_IN_USE`), DAS-04 |
| `GET /cards/:id/statements?status=closed&cursor=` | TAR-12 |
| `GET /charges?cardId=&from=&to=&query=&status=active\|finished&cursor=` | TAR-13 |
| `POST /fixed` con `cardId` | TAR-09 |

### Iteración 5: invertir, programados y compromisos

Un solo cambio de esquema, con una migración normal:

```prisma
enum TxOrigin { MANUAL FIXED ADJUSTMENT VALUATION SCHEDULED }
```

- **Programados (MOV-08).** `POST /transactions` con `date` posterior a hoy guarda `status: PENDING` y `origin: SCHEDULED`. `rateToBase` y `baseAmount` se calculan con la cotización del día como estimación y se recalculan y congelan al confirmar (`POST /transactions/confirm`, que ya acepta monto y fecha). Los pendientes con `date <= hoy` aparecen en "Para confirmar" sin importar su origen. Hoy el límite de fecha está solo en la web: el backend agrega `DATE_IN_FUTURE` para transferencias y ajustes, como ya hace con las valuaciones.
- **Invertir y rescatar (MOV-07).** No hay endpoint nuevo: la carga rápida usa `POST /transfers` con `intent: INVEST | REDEEM`. La validación de la intención contra el tipo de apartado (`TRANSFER_INTENT_MISMATCH`) y del plan ya existe. `GET /movements` suma el valor `INVESTMENT` a su filtro `type` para listar esas transferencias en el filtro "Inversiones".
- **Ajuste por tipo (CTA-06).** `POST /pockets/:id/adjust` sobre un apartado de inversión responde `USE_VALUATION`; el valor se actualiza con `POST /investments/valuations`.
- **Cambiar el apartado al editar (MOV-04).** `PATCH /transactions/:id` ya acepta `pocketId`; el servicio valida que el apartado nuevo sea del usuario (404 si no) y de la misma moneda (`CURRENCY_MISMATCH`). Los movimientos de origen `ADJUSTMENT` y `VALUATION` no cambian de apartado.
- **Una sola regla de compromisos.** `commitmentsByMonth` en `libs/domain` pasa a ser la fuente única del comprometido de un mes; `GET /commitments` y `GET /dashboard` la usan con la misma entrada:
  - parte pendiente de cada resumen no pagado (`statementTotals(...).pending`, por moneda) en lugar de sus cuotas sueltas, así un resumen pagado en parte compromete lo que falta;
  - fijos en apartado y en tarjeta (`pocketId` o `cardId`); el fijo en tarjeta se suma solo si su consumo del período todavía no existe, para no contarlo dos veces;
  - fijos ya confirmados en el período salen del comprometido;
  - programados `PENDING` del mes: gastos a comprometido, ingresos a esperados.
- **Libre este mes (DAS-05).** `freeThisMonth(expectedIncome, committed, spent, separated)` y `separatedThisMonth(transfers, pocketKinds)`: suma en moneda base las transferencias del mes de `AVAILABLE` a `SAVINGS`/`INVESTMENT` y resta las inversas; el resto no cuenta. `GET /dashboard` agrega `separated` a la respuesta.

| Método y ruta | Caso de uso |
| --- | --- |
| `POST /transactions` con fecha futura | MOV-08 |
| `PATCH /transactions/:id` con `pocketId` | MOV-04 |
| `POST /transfers` con `intent: INVEST \| REDEEM` desde la carga rápida | MOV-07 |
| `GET /movements?type=INVESTMENT` | MOV-07 |
| `GET /dashboard` con `separated` | DAS-05 |

### Empezar de cero (AUTH-09)

Sin cambios de esquema.

- `deleteUserData` (hoy en `admin-users.service.ts`) se divide en `deleteFinancialData(tx, userId, { keepCategories })`, con el orden de borrado que ya respeta las relaciones, y el borrado del usuario, que la usa y después borra sesiones, identidades, actividad, plan, solicitudes y el usuario. Las dos viven en un lugar común a `admin` y `users`.
- `UserOnboardingService` separa la creación de los datos iniciales (cuenta "Efectivo" con su Disponible y categorías) de la asignación del plan, así el reinicio reutiliza la primera sin tocar el plan.
- Con `keepCategories: true` no se toca ninguna categoría. Con `false` se borran todas y se vuelven a sembrar las sugeridas vigentes y las de sistema.
- Confirmación: `confirmEmail` debe coincidir (sin distinguir mayúsculas) y, si el usuario tiene contraseña, `password` se verifica como en el login. Errores `CONFIRMATION_MISMATCH` e `INVALID_CREDENTIALS`, con un límite de intentos propio del throttler más estricto que el general.
- Todo en una transacción de Prisma: borrado, datos iniciales y el registro `user.reset` en `AuditLog` con `actorId` y `targetUserId` iguales al usuario y los conteos en `payload`.
- `GET /users/me/data-summary` devuelve los conteos (los mismos que ve el administrador en ADM-03).

| Método y ruta | Caso de uso |
| --- | --- |
| `GET /users/me/data-summary` | AUTH-09 (conteos para la confirmación) |
| `POST /users/me/reset` con `{ confirmEmail, password?, keepCategories }` | AUTH-09 |

### Cuota en el resumen que falta pagar (TAR-03)

Sin cambios de esquema.

- `createChargeRequestSchema` y `updateChargeRequestSchema` suman `startStatement: 'OPEN' | 'PREVIOUS'` (por defecto `OPEN`), válido solo con `startInstallment > 1`.
- `libs/domain`: `previousStatementWindow(card, today, overrides)` devuelve el período anterior al abierto con sus fechas cuando `cierre < hoy <= vencimiento`, o nada. Tests con el ejemplo de la especificación, con un mes corto y con fechas corregidas.
- `charges.service`: el ancla de un consumo ya empezado deja de ser siempre `today`. Con `PREVIOUS`, la primera cuota va al período que devuelve `previousStatementWindow`; si no hay ventana, o ese resumen está cerrado o pagado en platin, responde `PREVIOUS_STATEMENT_NOT_AVAILABLE`. Al editar sin mandar `startStatement`, el ancla es el resumen donde está la primera cuota actual (no `today`), así una edición posterior no corre el plan.
- `GET /cards/:id` suma `previousStatement: { period, closingDate, dueDate } | null` para que el formulario sepa si mostrar la pregunta y con qué fechas.

| Método y ruta | Caso de uso |
| --- | --- |
| `POST /cards/:id/charges` y `PATCH /charges/:id` con `startStatement` | TAR-03 |
| `GET /cards/:id` con `previousStatement` | TAR-03 |

### Iteración 6: cuentas y reservas

En la interfaz, el apartado `AVAILABLE` es **el saldo de la cuenta** y los demás son **reservas**. En el código y en la base se sigue llamando `Pocket`; no se renombran tablas ni tipos.

Cambio de esquema, con una migración normal (el usuario va a recrear la base de producción, pero la migración tiene que funcionar también con datos):

```prisma
enum PocketKind { AVAILABLE SPENDING SAVINGS INVESTMENT }   // SPENDING = reserva "para gastar"
```

- Índice único parcial en SQL, dentro de la migración: un solo `AVAILABLE` por `(accountId, currency)`. Antes de crearlo, la migración convierte en `SPENDING` los `AVAILABLE` que sobran en cada cuenta y moneda (se queda como `AVAILABLE` el más antiguo).
- Crear una cuenta crea su `AVAILABLE` en pesos (ya pasa); `POST /accounts/:id/pockets` con `kind: AVAILABLE` agrega el saldo en otra moneda y responde `ACCOUNT_BALANCE_EXISTS` si esa moneda ya tiene uno. Un `AVAILABLE` no se crea, no se renombra a mano, no cambia de tipo y se archiva solo con la cuenta.
- Validaciones nuevas en los servicios, con Problem Details:
  - `POST/PATCH /transactions` (ingresos y gastos, incluidos programados), `POST /fixed`, `defaultPaymentPocketId` de una tarjeta y `POST /statements/:id/payments`: el apartado tiene que ser `AVAILABLE` → `ACCOUNT_BALANCE_REQUIRED`.
  - `POST /transfers`: al menos una punta `AVAILABLE` → `TRANSFER_NEEDS_ACCOUNT`. El servicio calcula `intent` a partir de los tipos de las puntas (el campo del request pasa a ser opcional e ignorado si no coincide).
  - `POST /pockets/:id/adjust`: sobre `AVAILABLE`, `SPENDING` y `SAVINGS`; sobre `INVESTMENT` sigue respondiendo `USE_VALUATION`.
  - `POST /goals` y `PATCH /goals/:id`: solo reservas `SAVINGS` o `INVESTMENT` (ya es así).
  - `PATCH /pockets/:id` con `kind`: entre `SPENDING`, `SAVINGS` e `INVESTMENT`; nunca hacia ni desde `AVAILABLE`.
  - El límite de plan de apartados cuenta las reservas (todo lo que no es `AVAILABLE`), como hoy.
- **Libre este mes (DAS-05).** `libs/domain`: `freeThisMonth({ inAccounts, toCollect, toPay, cardLater })` reemplaza a la versión anterior; se borra `separatedThisMonth`. El backend arma la entrada:
  - `inAccounts`: saldo de hoy de los apartados `AVAILABLE` y `SPENDING` no archivados, valuados en moneda base con la cotización de hoy;
  - `toCollect`: ingresos fijos del período sin confirmar y programados de ingreso pendientes;
  - `toPay`: el comprometido del período de `commitmentsByMonth` (la misma entrada que `GET /commitments`);
  - `cardLater`: cuotas de los consumos con fecha en el período cuyo resumen vence después del período;
  - para un período anterior: saldo de `AVAILABLE` y `SPENDING` al último día del período, sin los otros tres.
  - ADR 0029 sacó `cardLater` de la entrada y de la respuesta: `freeThisMonth({ inAccounts, toCollect, toPay })`.
- `GET /dashboard` cambia su respuesta (contrato y web en el mismo PR): `inAccounts`, `toCollect`, `toPay`, `cardLater`, `free`, y como datos `spent` (gastos confirmados del período + consumos con tarjeta del período por su total) y `saved` (transferencias del período desde `AVAILABLE`/`SPENDING` hacia `SAVINGS`/`INVESTMENT`, menos las inversas). Se quitan `separated` y `committed` sueltos.
- `GET /commitments`: cada ítem suma `payFrom: { pocketId, accountName, pocketName } | null` (resumen: el `defaultPaymentPocketId` de la tarjeta; fijo y programado: su apartado). `free` de cada mes pasa a llamarse `margin`.

| Método y ruta | Caso de uso |
| --- | --- |
| `POST /accounts/:id/pockets` con `kind: AVAILABLE` (saldo en otra moneda) | CTA-02 |
| `POST /transactions`, `POST /fixed`, pagos y tarjeta con `ACCOUNT_BALANCE_REQUIRED` | MOV-01, CTA-02 |
| `POST /transfers` con `TRANSFER_NEEDS_ACCOUNT` e intención calculada | MOV-02, CTA-05, 06 |
| `GET /dashboard` con la forma nueva | DAS-05 |
| `GET /commitments` con `payFrom` y `margin` | COM-02, 04 |

### Iteración 7: inicio práctico

Sin cambios de esquema.

- `libs/domain`: `freePerDay(free, today, period)` (días que faltan contando hoy, redondeo a pesos hacia abajo; `null` si el libre es 0 o negativo o si el período ya pasó) y `accountCoverage(spendable, toPay)` (alcanza o cuánto falta). Los ejemplos de la regla "Libre este mes" son tests literales.
- `GET /dashboard` suma, sin quitar nada:
  - `perDay` y `daysLeft`;
  - `received`: ingresos confirmados del período (el "entraron" del mes);
  - `accounts`: por cuenta y moneda, `{ accountId, name, currency, spendable, toPay, shortfall, payments (los próximos 3 del período, con fecha, descripción y monto), paymentsCount }`, armado con los ítems de `commitmentsByMonth` y su `payFrom`;
  - `unassigned`: lo que falta pagar este mes sin cuenta de pago, con el mismo formato;
  - `toPayItems`: todos los ítems de "para pagar este mes", para la hoja que se abre desde la tarjeta.
- Los últimos movimientos salen de `GET /movements?limit=5` (8 en escritorio) y las metas de `GET /goals`: no se duplican en el dashboard.

### Iteración 8: carga por texto y Telegram

Cambios de esquema en una migración normal; las razones están en `docs/adr/0026-carga-por-texto-y-telegram.md`.

```prisma
enum Channel { APP TELEGRAM }

// En Transaction y en CardCharge:
//   channel Channel @default(APP)        // por dónde entró; no cambia el origin

model SourceAlias {                       // TXT-02
  id        String   @id @default(uuid()) @db.Uuid
  userId    String   @db.Uuid
  alias     String                        // normalizado: minúsculas, sin tildes, sin espacios
  accountId String?  @db.Uuid             // una cuenta (se resuelve a su saldo en la moneda del monto)
  cardId    String?  @db.Uuid             // o una tarjeta; exactamente uno de los dos (check en SQL)
  @@unique([userId, alias])
}

model MerchantRule {                      // TXT-03
  id         String   @id @default(uuid()) @db.Uuid
  userId     String   @db.Uuid
  pattern    String                       // normalizado, una o más palabras enteras
  categoryId String   @db.Uuid
  createdVia Channel  @default(APP)
  createdAt  DateTime @default(now())
  @@unique([userId, pattern])
}

model TelegramLink {                      // BOT-01
  userId         String   @id @db.Uuid
  telegramUserId BigInt   @unique
  chatId         BigInt
  firstName      String?
  linkedAt       DateTime @default(now())
  lastSeenAt     DateTime?
}

model TelegramLinkCode {                  // BOT-01: un solo uso, 10 minutos
  id        String    @id @default(uuid()) @db.Uuid
  userId    String    @db.Uuid
  codeHash  String    @unique             // SHA-256 con pepper
  expiresAt DateTime
  usedAt    DateTime?
}

model BotDraft {                          // BOT-02: vence a las 2 horas
  id         String      @id @default(uuid()) @db.Uuid
  userId     String      @db.Uuid
  chatId     BigInt
  messageId  Int?                         // el mensaje del bot que se edita con cada cambio
  text       String                       // lo que escribió la persona
  draft      Json                         // TextEntryDraft, validado con Zod al leerlo
  options    Json?                        // las dos opciones de AMBIGUOUS_DATE
  awaiting   String?                      // "CATEGORY_NAME" cuando se pidió escribir una categoría
  status     DraftStatus @default(OPEN)   // OPEN CONFIRMED CANCELLED
  resultType String?                      // "TRANSACTION" | "CHARGE"
  resultId   String?     @db.Uuid
  expiresAt  DateTime
  createdAt  DateTime    @default(now())
  @@index([chatId, status])
}

model TelegramUpdate {                    // idempotencia del webhook; se limpia a los 3 días
  updateId   BigInt   @id
  receivedAt DateTime @default(now())
}

model UnparsedMessage {                   // BOT-06: 90 días
  id        String   @id @default(uuid()) @db.Uuid
  userId    String   @db.Uuid
  text      String
  error     String                        // código del parser
  channel   Channel
  createdAt DateTime @default(now())
  @@index([userId, createdAt])
}
```

- **Reglas globales (TXT-04)** sin tabla: un valor nuevo de configuración, `merchant-rules`, junto a `suggested-categories`, con `{ pattern, categoryName }[]` validado con Zod y editable por el administrador. La migración siembra estas 35: Coto, Carrefour, Día, Jumbo, Disco, Vea, ChangoMás, La Anónima y Makro → Supermercado; Rappi y PedidosYa → Delivery; YPF, Shell, Axion y Puma → Nafta; Uber, Cabify, DiDi y SUBE → Transporte; Netflix, Spotify, Disney, Max, Prime, YouTube e iCloud → Suscripciones; Edenor, Edesur, Metrogas, AySA, Personal, Movistar, Claro y Telecentro → Servicios; Farmacity → Farmacia.
- **Parser (`libs/domain/text-entry`)**: `parseTextEntry(text, context)` con `context = { today, aliases, rules, globalRules, categories }` y resultado `{ ok: true, draft } | { ok: false, error } | { ok: false, error: 'AMBIGUOUS_DATE', options }`. Los montos se arman con `Money`. Las validaciones que dependen de datos (moneda activada, saldo en esa moneda) van en `TextEntryService` del backend y en un helper equivalente de la web.
- **Web (TXT-01)**: el parser corre en el navegador con los datos que la app ya tiene (alias, reglas, categorías, última cuenta usada); no hay endpoint para interpretar.
- **Seguridad del bot**:
  - `POST /api/v1/telegram/webhook` se configura **directo contra Render**, no por Vercel. Esa ruta queda fuera de `ORIGIN_SECRET` y valida `X-Telegram-Bot-Api-Secret-Token` contra `TELEGRAM_WEBHOOK_SECRET` en tiempo constante; si no coincide, 401 sin más.
  - Solo `message` y `callback_query` de chats privados (`allowed_updates` al configurar el webhook).
  - **Idempotencia**: el `update_id` se inserta en `TelegramUpdate` dentro de la misma transacción que lo que el update cambia. Si ya existía, responde 200 sin hacer nada. Si algo falla antes de confirmar la transacción, responde 500 y Telegram reintenta.
  - Las respuestas a Telegram (`sendMessage`, `editMessageText`, `answerCallbackQuery`) se mandan después de confirmar la transacción; si fallan, se registra el error y el webhook igual responde 200.
  - `callback_data` (64 bytes como máximo): `<acción>:<draftId>`; el servicio busca el borrador por id **y** `chatId`, y si no coincide responde como vencido.
  - Límite de 30 updates por minuto por chat, en memoria (hay una sola instancia); si se escala, pasa a la base.
  - Limpieza sin cron: al procesar cualquier update y en `POST /sync` se borran los borradores vencidos, los `TelegramUpdate` de más de 3 días y los `UnparsedMessage` de más de 90.
- **Servidor dormido**: Render apaga el servicio gratuito después de 15 minutos sin tráfico y tarda alrededor de un minuto en despertar. Telegram reintenta los updates que no reciben 2xx y los guarda hasta 24 horas, y la idempotencia evita duplicados, así que el primer mensaje llega tarde pero llega una vez. Si la demora molesta: un ping externo a `/health` cada 14 minutos (configuración fuera del código, entra en las 750 horas del mes), la instancia paga de Render o la fase 16 (VPS).
- **Configurar el bot**: `nx run api:telegram-setup` llama a `setWebhook` (con `secret_token`, `allowed_updates` y `drop_pending_updates: false`) y a `setMyCommands` con los comandos de BOT-05.
- **Borrados**: eliminar la cuenta borra todo lo nuevo; "Empezar de cero" borra alias (con sus cuentas), borradores y mensajes no entendidos, y las reglas solo si no se mantienen las categorías.

| Método y ruta | Caso de uso |
| --- | --- |
| `PUT /accounts/:id/aliases`, `PUT /cards/:id/aliases` con `{ aliases: string[] }` | TXT-02 (`ALIAS_TAKEN` si otro recurso del usuario ya lo usa) |
| `GET /text-entry/context` | TXT-01: alias, reglas del usuario, reglas globales y última cuenta o tarjeta usada |
| `GET/POST /merchant-rules`, `PATCH/DELETE /merchant-rules/:id` | TXT-03 (`RULE_EXISTS`) |
| `GET/PUT /admin/settings/merchant-rules` | TXT-04 |
| `POST /telegram/link-code` | BOT-01: devuelve el enlace y el código |
| `GET /telegram/link`, `DELETE /telegram/link` | BOT-01 |
| `GET /telegram/unparsed`, `DELETE /telegram/unparsed/:id`, `DELETE /telegram/unparsed` | BOT-06 |
| `POST /telegram/webhook` | BOT-02 a 05 (sin JWT; secret de Telegram) |

### Iteración 9: cuotas

Sin cambios de esquema.

- `libs/domain`: `topInstallmentCounts(counts, defaults = [1, 3])` devuelve las dos cantidades más usadas según la regla "Cuotas más usadas", con su ejemplo como test literal.
- `GET /cards` y `GET /cards/:id` suman `topInstallments: [number, number]`, calculado con los consumos de los últimos 12 meses de esa tarjeta.
- `GET /cards/:id/statements/summary` devuelve, para todos los resúmenes de la tarjeta con cuotas, `{ period, dueDate, status, installmentsTotal (por moneda), installmentsCount, releases (lo que termina en ese resumen) }`, ordenados por período. El gráfico pagina sobre esta lista en el cliente.
- `GET /cards/:id/installments?period=YYYY-MM`: las cuotas del resumen de ese período, cada una con `{ chargeId, description, number, count, amount, paidThrough (cuántas quedan cubiertas hasta ese resumen), remainingAfter }`. Sin `period` sigue respondiendo como hoy.
- Web: `pl-installments-picker` (tres opciones en una fila, "Otra" con un campo numérico de 1 a 60) reemplaza la lista de cantidades en la carga rápida y en `charge-form-sheet`. La pestaña Cuotas guarda el período elegido en la URL (`?period=2026-12`), así "atrás" del navegador y recargar la página lo mantienen.

| Método y ruta | Caso de uso |
| --- | --- |
| `GET /cards` y `GET /cards/:id` con `topInstallments` | TAR-02 |
| `GET /cards/:id/statements/summary` | TAR-05, COM-03 |
| `GET /cards/:id/installments?period=YYYY-MM` | TAR-05 |

### Iteración 10: navegación reagrupada

Sin cambios de esquema ni de API; las razones están en `docs/adr/0031-navegacion-reagrupada.md`.

- Rutas nuevas, cada pestaña una ruta hija de un componente de sección:
  - `/app/compromisos` → `CommitmentsSection` con `''` (Próximos meses, `CommitmentsPage`), `fijos` (`FixedPage`) y `para-confirmar` (`PendingPage`).
  - `/app/ahorros` → `SavingsSection` con `''` (Metas y ahorros, `SavingsPage`) e `inversiones` (`InvestmentsPage`).
  - Redirecciones con `pathMatch: 'full'`: `/app/fijos`, `/app/pendientes` e `/app/inversiones`. `/app/inversiones/actualizar`, `/app/metas/:id`, `/app/categorias` y `/app/perfil` no cambian.
- El contador de pendientes de la navegación sale de `GET /movements?status=PENDING&until=<hoy>&limit=100`, en un servicio de raíz que se recarga con la clave `movements` del `RefreshBus`.
- Metas y ahorros separa las reservas por `kind` (`SAVINGS` en esta pestaña, `INVESTMENT` en Inversiones) con los datos que ya trae. La tarjeta "De eso, invertido" usa `GET /investments`.

### Iteración 11: el mes de punta a punta

Sin cambios de esquema.

- `libs/domain`: `monthFlow(input)` arma, por moneda, `{ opening, received, toCollect, paidOut, reserved, other, toPay, free }` y verifica la identidad de la regla "Cómo se llega al libre". Recibe los movimientos y transferencias del período ya agrupados por tipo y por moneda; valúa todo con la cotización de hoy al final. El ejemplo de la regla (con y sin exceso) es un test literal; más un caso con un cambio de pesos a dólares dentro de una cuenta y otro con un ajuste.
- `opening` es el saldo de `AVAILABLE` y `SPENDING` al último día del mes anterior, con el mismo cálculo que el libre de un mes anterior.
- `GET /dashboard` suma `opening`, `received`, `paidOut`, `reserved` y `other`, y `free` sale de `monthFlow` (tiene que dar lo mismo que hoy). Se quita `spent`, que solo usaba el bloque "El mes hasta hoy".
- `GET /dashboard/summary?period=YYYY-MM`: el resumen del mes para la hoja, con los ingresos por categoría, lo pagado por categoría (6 y "Otras") y por tarjeta (con el período de compras de cada resumen), lo reservado por reserva y los ids de los movimientos de cada grupo. Se pide al abrir la hoja.
- `GET /dashboard/income?period=YYYY-MM`: los ingresos cobrados y por cobrar del período, para la hoja de "Ingresos del mes".

| Método y ruta | Caso de uso |
| --- | --- |
| `GET /dashboard` con `opening`, `received`, `paidOut`, `reserved` y `other` | DAS-05 |
| `GET /dashboard/summary?period=YYYY-MM` | DAS-05 (resumen del mes) |
| `GET /dashboard/income?period=YYYY-MM` | DAS-05 (ingresos del mes) |

### Iteración 13: onboarding

Sin cambios de esquema; las decisiones están en `docs/adr/0035-onboarding.md`.

- **Estado** en `User.preferences.onboarding`, validado con Zod en `libs/contracts`: `{ status: 'IN_PROGRESS' | 'DONE', steps: { accounts, cards, cardCharges, fixed } }`, cada paso `'PENDING' | 'DONE' | 'SKIPPED' | 'LATER'`, más `dismissedAt` para "Ahora no". Sin `onboarding` en las preferencias, el usuario cuenta como `DONE` (las cuentas viejas).
- **Registro**: `UserOnboardingService` deja de crear "Efectivo"; crea las categorías y el plan, y escribe `onboarding: { status: 'IN_PROGRESS', steps: … 'PENDING' }`. "Empezar de cero" vuelve a escribir ese estado.
- **Endpoints**:
  - `GET /onboarding` devuelve el estado y lo necesario para cada paso (cuentas comunes sugeridas, límites del plan, qué ya se creó).
  - `PATCH /onboarding/steps/:step` con `{ status }` marca un paso; cuando los cuatro están `DONE` o `SKIPPED`, `status` pasa a `DONE`.
  - `POST /onboarding/dismiss` guarda `dismissedAt` ("Ahora no").
  - Los datos se crean con los endpoints de siempre (`POST /accounts`, `POST /cards`, `POST /cards/:id/charges` con `startInstallment`, `POST /fixed`); no hay endpoint de "onboarding completo".
- `POST /fixed` acepta `startPeriod`; la web lo manda en el mes que viene para un fijo cuyo día ya pasó, salvo "Todavía no lo cobré/pagué". La función `fixedStartPeriod(dayOfMonth, today, alreadyHappened)` va en `libs/domain`, con el ejemplo de la regla como test.
- **Web**: ruta `/app/bienvenida/:paso` (carga diferida). El guard de `/app` lleva ahí si `status` es `IN_PROGRESS` y nunca se tocó un paso; después, el inicio muestra `OnboardingResumeCard` mientras haya pasos `PENDING` o `LATER` y no se haya elegido "Ahora no" en esta sesión.
- **Métricas**: ADM-02 suma cuentas creadas en el período que terminaron el onboarding y el último paso tocado de las que no.

| Método y ruta | Caso de uso |
| --- | --- |
| `GET /onboarding` | AUTH-05 |
| `PATCH /onboarding/steps/:step` | AUTH-05 |
| `POST /onboarding/dismiss` | AUTH-11 |
| `POST /fixed` con `startPeriod` | AUTH-05 (fijos cuyo día ya pasó) |

### Iteración 14: Mercado Pago

Cambios de esquema en una migración normal de la fase 41; las razones están en `docs/adr/0037-conexion-con-mercado-pago.md`. La fase 40 no cambia el esquema: confirma qué informa la API y puede ajustar los `kind` de abajo (con su propio ADR).

La implementación (fase 41, `docs/adr/0039-mercado-pago-implementacion.md`) suma `FeedSkippedMovement` (ids que quedaron afuera del límite, para no contarlos dos veces), `direction` y `refundOf` en `ExternalMovement`, la unicidad de `FeedConnection.accountId` y un trigger que pasa a `DISMISSED` lo que se borra. El filtro "Para categorizar" es `GET /movements?uncategorized=true`.

```prisma
enum Channel { APP TELEGRAM MERCADO_PAGO }

enum FeedProvider { MERCADO_PAGO }

enum FeedStatus {
  NEEDS_ACCOUNT    // autorizado, falta elegir la cuenta de platin
  ACTIVE
  NEEDS_RECONNECT  // la renovación falló o Mercado Pago revocó el permiso
}

enum ExternalMovementKind {
  INCOME           // entró al saldo
  EXPENSE          // salió del saldo
  YIELD            // rendimiento del saldo
  RESERVE_IN       // del saldo a una reserva
  RESERVE_OUT      // de una reserva al saldo
  FX               // compra o venta de moneda dentro de la cuenta
  REFUND           // devolución de un movimiento ya traído
}

enum ExternalMovementStatus {
  APPLIED          // creó un Transaction o un Transfer
  LINKED           // se vinculó a uno ya cargado (MPG-06)
  HELD             // "Para revisar" (MPG-09)
  DISMISSED        // la persona borró lo que había creado: no vuelve a entrar
}

model FeedConnection {                    // MPG-01, 10
  id               String       @id @default(uuid()) @db.Uuid
  userId           String       @db.Uuid
  provider         FeedProvider
  externalUserId   String                    // el user_id de Mercado Pago
  accountId        String?      @db.Uuid     // la cuenta de platin; null mientras NEEDS_ACCOUNT
  status           FeedStatus
  accessTokenEnc   Bytes?                    // AES-256-GCM con FEED_TOKEN_KEY; null al desconectar
  refreshTokenEnc  Bytes?
  tokenExpiresAt   DateTime?
  cursor           String?                   // hasta dónde llegó la sincronización de respaldo
  connectedAt      DateTime     @default(now())
  lastEventAt      DateTime?
  @@unique([userId, provider])
  @@unique([provider, externalUserId])       // una cuenta de Mercado Pago, un usuario de platin
}

model FeedReserve {                       // MPG-05
  id                String  @id @default(uuid()) @db.Uuid
  connectionId      String  @db.Uuid
  externalReserveId String
  name              String                   // el nombre en Mercado Pago, para mostrarlo al asignar
  currency          Currency
  pocketId          String? @db.Uuid         // la reserva de platin; null hasta asignarla
  @@unique([connectionId, externalReserveId])
}

model ExternalMovement {                  // un movimiento de Mercado Pago ya procesado
  id            String                 @id @default(uuid()) @db.Uuid
  userId        String                 @db.Uuid
  connectionId  String                 @db.Uuid
  externalId    String                           // id en Mercado Pago
  kind          ExternalMovementKind
  status        ExternalMovementStatus
  holdReason    String?                          // RESERVE_NOT_MAPPED | CURRENCY_NOT_ENABLED | NO_BALANCE_IN_CURRENCY | NO_ACCOUNT
  amount        Decimal                @db.Decimal(18, 2)   // neto, positivo
  amountIn      Decimal?               @db.Decimal(18, 2)   // solo FX: lo que entró en la otra moneda
  currency      Currency
  currencyIn    Currency?
  date          DateTime               @db.Date
  occurredAt    DateTime                         // para ordenar dentro del día
  description   String                           // comercio o contraparte
  externalReserveId String?
  transactionId String?                @db.Uuid @unique
  transferId    String?                @db.Uuid @unique
  createdAt     DateTime               @default(now())
  @@unique([connectionId, externalId])           // idempotencia de webhook y sincronización
  @@index([userId, status])
}

model FeedDailyUsage {                    // MPG-07: lo creado y lo que quedó afuera, por día
  userId    String   @db.Uuid
  day       DateTime @db.Date
  created   Int      @default(0)
  overLimit Int      @default(0)
  @@id([userId, day])
}

model FeedWebhookEvent {                  // idempotencia por x-request-id; se limpia a los 3 días
  requestId  String   @id
  receivedAt DateTime @default(now())
}
```

- **Proveedor**: `AccountFeedProvider` con `buildAuthorizationUrl`, `exchangeCode`, `refresh`, `verifyWebhook(headers, query)`, `getMovement(token, resourceId)` y `listSince(token, cursor)`. Todos devuelven `ExternalMovementInput` (los campos de `ExternalMovement` sin estado) o nada si el recurso no es un movimiento terminado (pendiente, rechazado). `MercadoPagoProvider` lo implementa con `fetch`; en los tests se reemplaza por uno falso. `FeedProviderRegistry` habilita un proveedor solo si sus variables están definidas, como `OAuthProviderRegistry`.
- **Dominio (`libs/domain/account-feed`)**:
  - `planExternalMovement(movement, context)` con `context = { account, pockets, enabledCurrencies, reserves, candidates, rules, globalRules, categories, usage, limit }` devuelve `{ action: 'CREATE_TRANSACTION', type, categoryId | null } | { action: 'CREATE_TRANSFER', fromPocketId, toPocketId } | { action: 'LINK', transactionId | transferId } | { action: 'HOLD', reason } | { action: 'OVER_LIMIT' }`.
  - `findDuplicate(movement, candidates)` con la regla "Ya lo cargaste" (los candidatos son ingresos, gastos y transferencias del saldo de la cuenta en la ventana de ±2 días, sin vínculo) y `checkDailyLimit(limit, usedToday)`.
  - La búsqueda por reglas de comercio reutiliza la de `text-entry` (palabra entera, sin tildes).
  - Los ejemplos de la regla "Mercado Pago" son tests literales.
- **Conectar (MPG-01)**: la web llama a `POST /feeds/:provider/connect` (autenticado). La API genera `state` y el verificador PKCE, los guarda con el `userId` en una cookie firmada `feed_tx` (httpOnly, Secure, `SameSite=Lax`, `Path=/api/v1/feeds`, 10 minutos) **en esa misma respuesta** y devuelve la URL de autorización; la web navega a ella. Mercado Pago vuelve a `GET /feeds/:provider/callback?code=&state=` (por Vercel, en `PUBLIC_APP_URL`), que compara `state` con la cookie, canjea el código, crea la conexión en `NEEDS_ACCOUNT` y redirige a `/app/perfil/mercado-pago`. Como la cookie solo la puede poner una pantalla de platin con sesión, un enlace ajeno no conecta la cuenta de Mercado Pago de otra persona a la suya. Si `externalUserId` ya está conectado a otro usuario: `FEED_ACCOUNT_TAKEN`.
- **Webhook**: `POST /api/v1/feeds/:provider/webhook` se configura **directo contra Render**, fuera de `ORIGIN_SECRET` y del JWT, como el de Telegram.
  - Valida `x-signature` (`ts` y `v1`) con HMAC-SHA256 del manifiesto `id:<data.id>;request-id:<x-request-id>;ts:<ts>;` y `MERCADOPAGO_WEBHOOK_SECRET`, en tiempo constante; firma inválida o `ts` de más de 5 minutos → 401.
  - Busca la conexión por el `user_id` del aviso; si no hay una activa, 200 sin hacer nada.
  - Lee el movimiento con `getMovement` (el cuerpo del aviso no se usa como dato), corre `planExternalMovement` y escribe todo en una transacción: `FeedWebhookEvent`, `ExternalMovement`, el `Transaction` o `Transfer` y `FeedDailyUsage`. La restricción única `(connectionId, externalId)` hace que un segundo aviso del mismo movimiento no cree nada.
  - Si Mercado Pago no responde o la transacción falla → 500 y Mercado Pago reintenta. Un problema de datos del usuario nunca es un error: queda `HELD` y se responde 200.
  - El aviso `mp-connect` de desvinculación pasa la conexión a `NEEDS_RECONNECT` y borra las credenciales.
- **Sincronización de respaldo**: `POST /sync` renueva el token si vence en menos de 30 días y, para cada conexión activa, llama a `listSince(cursor)` (como mucho los últimos 7 días) y procesa cada movimiento con el mismo servicio que el webhook. Vuelve a intentar los `HELD` cuyo motivo ya se resolvió. Limpia los `FeedWebhookEvent` de más de 3 días.
- **Servidor dormido**: igual que con Telegram, el primer aviso despierta a Render y puede llegar tarde. Qué reintenta Mercado Pago y por cuánto tiempo se verifica en la fase 40; la sincronización de respaldo cubre lo que no se reintente.
- **Crear los movimientos**: con los servicios de siempre (`TransactionsService`, `TransfersService`) con `channel: MERCADO_PAGO`, la cotización del día del tipo preferido y sin validar el límite de fecha futura. Los ingresos y gastos van al apartado Disponible de la cuenta en esa moneda; una reserva asignada es la otra punta de `RESERVE_IN`/`RESERVE_OUT`.
- **Borrar y convertir (MPG-08)**: borrar un movimiento creado desde Mercado Pago deja su `ExternalMovement` en `DISMISSED`. `POST /transactions/:id/convert` con `{ to: 'TRANSFER', toAccountId }`, `{ to: 'RESERVE', toPocketId }` (una reserva de la misma cuenta, ADR 0038) o `{ to: 'CARD_PAYMENT', statementId }` reemplaza el `Transaction` por un `Transfer` en una transacción y mueve el vínculo del `ExternalMovement`. Solo para movimientos con `channel: MERCADO_PAGO` (`NOT_CONVERTIBLE` si no).
- **Límite (MPG-07)**: `Plan.limits` suma `maxFeedMovementsPerDay: int | null`; la migración lo agrega a los planes existentes (Gratis 1, los demás `null`). `EntitlementsService.feedQuota(userId, day)` lo resuelve y `planExternalMovement` decide; `OVER_LIMIT` solo incrementa `FeedDailyUsage.overLimit`, sin guardar el movimiento.
- **Para categorizar (MPG-04)**: `GET /transactions?uncategorized=true` y `uncategorizedCount` en `GET /dashboard`. Presupuestos, reportes y gráficos agrupan `categoryId = null` como "Sin categoría".
- **Privacidad**: los tokens nunca salen del servidor ni van a los logs; los logs del webhook guardan el id del movimiento, no montos ni contrapartes. El módulo `admin` solo ve conteos (conexiones activas, movimientos por semana, porcentaje en "Para revisar").
- **Borrados**: "Empezar de cero" borra `FeedConnection`, `FeedReserve`, `ExternalMovement` y `FeedDailyUsage` del usuario (pierde la cuenta conectada); eliminar la cuenta, también.

| Método y ruta | Caso de uso |
| --- | --- |
| `GET /feeds` | Proveedores habilitados y el estado de cada conexión del usuario |
| `POST /feeds/:provider/connect` | MPG-01: cookie `feed_tx` y URL de autorización |
| `GET /feeds/:provider/callback` | MPG-01 (sin JWT; cookie `feed_tx`) |
| `PATCH /feeds/:provider` con `{ accountId }` | MPG-01: elegir o cambiar la cuenta de platin |
| `GET /feeds/:provider/reserves`, `PUT /feeds/:provider/reserves/:id` con `{ pocketId }` | MPG-05 |
| `GET /feeds/:provider/held` | MPG-09: lo retenido, con su motivo |
| `GET /feeds/:provider/usage` | MPG-07: creados y fuera del límite hoy, y el límite |
| `DELETE /feeds/:provider` | MPG-10 |
| `POST /feeds/:provider/webhook` | MPG-02, 05 (sin JWT; firma de Mercado Pago) |
| `POST /external-movements/:id/unlink` | MPG-06: "No es el mismo" |
| `POST /transactions/:id/convert` | MPG-08 |
| `GET /transactions?uncategorized=true` | MPG-04 |


### Iteración 15: inversiones con precio

Las decisiones están en `docs/adr/0040-inversiones-con-precio.md`. Las cantidades usan `Decimal(24, 8)` y los precios `Decimal(18, 6)`, como las cotizaciones.

```prisma
enum PriceSource      { DATA912 ARGENTINADATOS COINGECKO }
enum ValuationSource  { MANUAL AUTO }
enum HoldingDirection { IN OUT }

// Catálogo compartido (no es dato de un usuario, como ExchangeRate).
model Instrument {
  id         String         @id @default(uuid()) @db.Uuid
  source     PriceSource
  externalId String         // ticker ("AAPL"), nombre del fondo con su clase o id de CoinGecko ("bitcoin")
  symbol     String         // lo que se muestra: "AAPL", "BTC", "Super Ahorro $"
  name       String         // "Apple Inc.", "Super Ahorro $ - Clase A", "Bitcoin"
  type       InstrumentType // CEDEAR, STOCK, MUTUAL_FUND o CRYPTO
  currency   Currency
  category   String?        // categoría de FCI en ArgentinaDatos ("mercadoDinero", "rentaVariable"...)
  active     Boolean        @default(true) // false si dejó de informar precio
  updatedAt  DateTime       @updatedAt
  @@unique([source, externalId])
  @@index([type, active])
}

model InstrumentPrice {
  instrumentId String   @db.Uuid
  date         DateTime @db.Date            // fecha del precio según el proveedor
  price        Decimal  @db.Decimal(18, 6)
  fetchedAt    DateTime @default(now())
  @@id([instrumentId, date])
}

// Un apartado de inversión vinculado a un instrumento (INV-07). 1 a 1 con el apartado.
model PocketHolding {
  pocketId     String   @id @db.Uuid
  instrumentId String   @db.Uuid
  initialUnits Decimal  @default(0) @db.Decimal(24, 8)
  createdAt    DateTime @default(now())
  @@index([instrumentId])
}

// Corrección de cantidad sin mover plata (INV-10).
model HoldingAdjustment {
  id        String           @id @default(uuid()) @db.Uuid
  pocketId  String           @db.Uuid
  date      DateTime         @db.Date
  units     Decimal          @db.Decimal(24, 8) // siempre positivo; el signo lo da direction
  direction HoldingDirection
  note      String?
  createdAt DateTime         @default(now())
  @@index([pocketId, date])
}

// Condiciones de un plazo fijo (INV-12). 1 a 1 con el apartado.
model TermDeposit {
  pocketId  String   @id @db.Uuid
  principal Decimal  @db.Decimal(18, 2)
  tna       Decimal  @db.Decimal(9, 6)   // 0.300000 = 30 %
  startDate DateTime @db.Date
  endDate   DateTime @db.Date
}

model Transfer {
  // ...
  units Decimal? @db.Decimal(24, 8) // solo si un lado es un apartado vinculado (INV-09)
}

model PocketValuation {
  // ...
  source ValuationSource @default(MANUAL) // AUTO = valuación de fin de mes (INV-11)
}
```

- `PocketHolding`, `HoldingAdjustment` y `TermDeposit` se borran en cascada con su apartado y se filtran por `userId` a través de él. Un apartado no puede tener `PocketHolding` y `TermDeposit` a la vez (validación en el servicio).
- `PocketHolding` solo es válido si el apartado es `INVESTMENT`, su `instrument` coincide con el `type` del instrumento y su moneda con `currency` (`INSTRUMENT_TYPE_MISMATCH`, `INSTRUMENT_CURRENCY_MISMATCH`). `TermDeposit` solo si el `instrument` es `TERM_DEPOSIT`.
- **Endpoints**:
  - `GET /instruments?type=&q=` busca en el catálogo (activos; por `symbol` o `name`, sin distinguir mayúsculas ni tildes; 20 resultados).
  - `PUT /pockets/:id/holding` con `{ instrumentId, initialUnits }` vincula o cambia el instrumento; `DELETE /pockets/:id/holding` pasa la inversión a mano (las valuaciones y movimientos quedan).
  - `POST /pockets/:id/holding/adjustments` con `{ date, units, direction, note? }` y `DELETE /holding-adjustments/:id` (INV-10). Una corrección que deja la cantidad negativa responde `HOLDING_UNITS_NEGATIVE`.
  - `PUT /pockets/:id/term-deposit` con `{ principal, tna, startDate, endDate }` (INV-12); `endDate` posterior a `startDate` (`TERM_DEPOSIT_DATES`).
  - `POST /transfers` acepta `units` cuando un lado es un apartado vinculado y lo exige en ese caso (`UNITS_REQUIRED`); rescatar más de lo que hay responde `HOLDING_UNITS_NEGATIVE`.
  - `GET /investments` suma, en cada apartado, `pricing: { mode: 'MANUAL' | 'MARKET' | 'TERM_DEPOSIT', units, price, priceDate, stale, marketValue, liveYield, liveYieldRate, listing, termDeposit }`; `listing` es el instrumento vinculado (símbolo, nombre, tipo y moneda). `GET /pockets/:id/investment` devuelve uno solo, para su detalle (ADR 0041). Los totales y la composición usan `marketValue` en los automáticos. `overdue` solo mira los apartados a mano.
  - `POST /sync` crea las valuaciones automáticas del mes anterior (INV-11) y refresca los precios de los instrumentos en uso.

| Método y ruta | Caso de uso |
| --- | --- |
| `GET /instruments?type=&q=` | INV-07 |
| `PUT/DELETE /pockets/:id/holding` | INV-07 |
| `POST /pockets/:id/holding/adjustments`, `DELETE /holding-adjustments/:id` | INV-10 |
| `PUT /pockets/:id/term-deposit` | INV-12 |
| `POST /transfers` con `units` | INV-09 |
| `GET /investments` con `pricing` | INV-08 |
| `POST /sync` (valuaciones automáticas) | INV-11 |


### Iteración 16: bonos y cartera

Las decisiones están en `docs/adr/0042-bonos-y-cartera.md`.

```prisma
enum InstrumentType { CEDEAR STOCK MUTUAL_FUND TERM_DEPOSIT CRYPTO BOND CORPORATE_BOND OTHER }

model Transfer {
  // ...
  payout Boolean @default(false) // cobro de renta o amortización de un bono u ON: REDEEM sin units (INV-14)
}
```

- La restricción `CHECK` de unidades pasa a: `units` positivo, o nulo cuando `payout` es `true`. `payout` solo con `intent = REDEEM` y origen en un apartado vinculado a un `BOND` o `CORPORATE_BOND`; si no, `PAYOUT_NOT_ALLOWED`.
- **Endpoints**:
  - `GET /instruments?type=&q=` devuelve en cada resultado `price` y `priceDate` (nulos si nunca tuvo precio), con el precio que vino en la descarga del catálogo.
  - `POST /accounts/:id/pockets` acepta `holding: { instrumentId, units, cost? }` para los tipos con precio. En una transacción: crea la reserva con `initialBalance = cost ?? valor de hoy`, la vincula y registra la valuación `AUTO` de hoy si el valor difiere de lo pagado. Con `holding`, `initialBalance` no se acepta (`INITIAL_BALANCE_WITH_HOLDING`). Sin precio para el instrumento, `cost` es obligatorio (`COST_REQUIRED`).
  - `PUT /pockets/:id/holding` sobre una reserva que ya existe registra la valuación `AUTO` de hoy al valor de mercado (si no hay una hoy o después).
  - `POST /investments/valuations` rechaza las reservas vinculadas y los plazos fijos con `VALUATION_AUTOMATIC` (409).
  - `POST /transfers` acepta `payout: true` sin `units` (INV-14).
  - `GET /investments?accountId=` filtra por cuenta (404 si la cuenta no es del usuario). Cada posición suma `weight` (su peso en el total de la respuesta, en moneda base, ratio con 4 decimales) y la respuesta suma `byCurrency` (valor en moneda base por moneda, con su peso) y `byAccount` (lo mismo por cuenta).
  - `GET /investments/history?accountId=&months=12` devuelve `{ currency, points: [{ period, value, invested }] }`: valor e invertido en moneda base al último día de cada mes, y un último punto con el valor en vivo de hoy.
- **Script** `apps/api/scripts/reconcile-linked-investments.mjs` (con `--dry-run`): valuación `AUTO` de hoy para cada reserva vinculada cuyo saldo no coincide con su valor de mercado. Opcional: se corre una vez contra producción después del deploy de la fase 45, desde una máquina local con el `DATABASE_URL` de Neon; si no, la valuación automática de fin de mes hace la misma corrección (ADR 0043).

| Método y ruta | Caso de uso |
| --- | --- |
| `GET /instruments` con `price` y `priceDate` | INV-15 |
| `POST /accounts/:id/pockets` con `holding` | INV-16 |
| `PUT /pockets/:id/holding` con valuación de hoy | INV-16 |
| `POST /investments/valuations` con `VALUATION_AUTOMATIC` | INV-16 |
| `POST /transfers` con `payout` | INV-14 |
| `GET /investments?accountId=` con `weight`, `byCurrency` y `byAccount` | INV-17 |
| `GET /investments/history?accountId=&months=` | INV-17 |

### Iteración 17: el agente

La especificación y el diseño completos están en `docs/agente.md` ("Herramientas", "Arquitectura"); las decisiones, en `docs/adr/0045-agente-de-ia.md`. Lo que cambia en la arquitectura:

**Módulo `agent` (API)**

| Pieza | Qué hace |
| --- | --- |
| `AgentController` | `GET /agent/status`, `POST /agent/activation`, `DELETE /agent/activation`, `GET /agent/conversations`, `GET /agent/conversations/:id`, `DELETE /agent/conversations/:id`, `DELETE /agent/conversations`, `POST /agent/conversations/:id/messages` (SSE; `:id` = `new` empieza una), `POST /agent/uploads` |
| `ProposalsController` | `POST /agent/proposals/:id/confirm`, `PATCH /agent/proposals/:id/items/:itemId`, `POST /agent/proposals/:id/cancel`, `POST /agent/proposals/:id/undo` |
| `AgentService` | El ciclo de cada mensaje: arma el contexto (instrucciones, "hoy", los mensajes guardados), llama al modelo, ejecuta las herramientas de lectura (hasta 6 vueltas), junta las acciones en una propuesta y guarda todo |
| `ToolRegistry` | Herramientas de lectura y de acción: nombre, descripción, esquema Zod (convertido con `z.toJSONSchema`) y manejador |
| `ProposalsService` | Confirmar todo o nada dentro de `PrismaService.inTransaction`, cancelar, editar un ítem y deshacer |
| `LlmClient` | Interfaz (`chat` con streaming y `extract` con salida estructurada). `OpenAiLlmClient` en `llm/`; los tests usan uno guionado |
| `AgentUsageService` | Cuenta mensajes por día e importaciones por mes (`AgentDailyUsage`) y aplica los límites del plan |
| `UploadsService` | Recibe el archivo, lo cifra (`AGENT_FILE_KEY`), calcula la huella y lo borra a las 24 horas |
| `StatementImportService` | Extrae el texto del PDF (`unpdf`) o manda la imagen, pide `statementExtractSchema`, ubica el resumen y compara con `matchStatementLines` |
| `HoldingsImportService` | Lee el CSV o XLSX, busca o pide el mapeo (`holdingsMappingSchema`), lo aplica con `applyHoldingsMapping` y compara con las inversiones |

Todo el módulo exige la funcionalidad `agent` del plan y el consentimiento (`AGENT_NOT_ENABLED`), salvo `GET /agent/status` y `POST /agent/activation`.

**Transacción de contexto.** `PrismaService.inTransaction(fn)` guarda la transacción en un `AsyncLocalStorage`; adentro, todo `this.prisma` usa esa transacción y los `$transaction` anidados corren en ella. La usa la confirmación de propuestas (ADR 0045).

**Esquema (agregados)**

```prisma
enum Channel { APP TELEGRAM MERCADO_PAGO AGENT }

enum AgentMessageRole { USER ASSISTANT TOOL }
enum ProposalStatus { OPEN CONFIRMED CANCELLED EXPIRED UNDONE }
enum AgentUploadKind { STATEMENT HOLDINGS }

model User {
  // ...
  agentEnabledAt      DateTime? // AGT-07: consentimiento; null = apagado
  agentConsentVersion String?
}

model AgentConversation {
  id            String   @id @default(uuid()) @db.Uuid
  userId        String   @db.Uuid
  title         String
  knownIds      String[] // ids devueltos por las herramientas de lectura
  lastMessageAt DateTime @default(now())
  createdAt     DateTime @default(now())
  // mensajes y propuestas en cascada; se borra a los 30 días sin mensajes
}

model AgentMessage {
  id             String           @id @default(uuid()) @db.Uuid
  conversationId String           @db.Uuid
  role           AgentMessageRole
  content        String
  toolCalls      Json?            // pedidos del modelo (rol ASSISTANT) o resultado (rol TOOL)
  toolCallId     String?
  proposalId     String?          @db.Uuid
  uploadId       String?          @db.Uuid
  inputTokens    Int              @default(0)
  outputTokens   Int              @default(0)
  createdAt      DateTime         @default(now())
}

model AgentProposal {
  id             String         @id @default(uuid()) @db.Uuid
  userId         String         @db.Uuid
  conversationId String         @db.Uuid
  items          Json           // AgentProposalItem[], validado con Zod al leer
  status         ProposalStatus @default(OPEN)
  results        Json?          // lo que creó cada ítem, para deshacer
  error          Json?          // el ítem que falló y por qué
  expiresAt      DateTime
  confirmedAt    DateTime?
  createdAt      DateTime       @default(now())
}

model AgentUpload {
  id          String          @id @default(uuid()) @db.Uuid
  userId      String          @db.Uuid
  kind        AgentUploadKind
  fileName    String
  mimeType    String
  sha256      String
  data        Bytes?          // cifrado; null después de procesarlo o a las 24 horas
  proposalId  String?         @db.Uuid
  expiresAt   DateTime
  createdAt   DateTime        @default(now())
}

model ImportMapping {
  id          String   @id @default(uuid()) @db.Uuid
  fingerprint String
  userId      String?  @db.Uuid // null = global
  mapping     Json     // HoldingsMapping
  createdAt   DateTime @default(now())
  @@unique([fingerprint, userId])
}

model AgentDailyUsage {
  userId   String   @db.Uuid
  day      DateTime @db.Date
  messages Int      @default(0)
  imports  Int      @default(0)
  @@id([userId, day])
}
```

`PlanLimits` suma `agent`, `maxAgentMessagesPerDay` y `maxAgentImportsPerMonth` (en el JSON de `Plan.limits`).

**`libs/domain`**: `matchStatementLines`, `statementChecksum`, `applyHoldingsMapping`, `headersFingerprint`, `parseLocalNumber` y `proposalUndoable`, con tests y los ejemplos de `docs/agente.md` como tests literales.

**`libs/contracts`**: `agent.ts` con el estado, los mensajes, los eventos SSE, las propuestas y sus ítems, `statementExtractSchema`, `holdingsMappingSchema` y las respuestas de los endpoints.

**Web: feature `agent`**

- `AgentLauncher` en el shell: botón en la barra lateral y botón flotante en celular. Abre `AgentPanel`: panel a la derecha en escritorio (420 px) y hoja inferior a pantalla casi completa en celular.
- `AgentStore` (signals): la conversación abierta, el texto parcial del streaming y el estado. Lee el SSE con `HttpClient` (`observe: 'events'`, `reportProgress`).
- Componentes: `AgentMessageView`, `ProposalCard`, `StatementReview`, `HoldingsReview`, `AgentComposer` (texto y adjuntar) y `AgentActivation` (consentimiento).
- Perfil › Agente (`AgentSettings`): activar, desactivar, historial y uso.
- Al confirmar o deshacer, invalida en `RefreshBus` lo que tocaron los ítems.

**Variables de entorno**: `AGENT_LLM_API_KEY`, `AGENT_LLM_BASE_URL` (opcional), `AGENT_CHAT_MODEL`, `AGENT_FILES_MODEL` y `AGENT_FILE_KEY`.

## Backend

Un módulo de Nest por dominio; los controladores son finos, los servicios orquestan y las reglas viven en `libs/domain`.

### Módulos

| Módulo | Responsabilidad | Usa de `libs/domain` |
| --- | --- | --- |
| `auth` | Registro, login, refresh, logout | — |
| `users` | Perfil y preferencias | — |
| `accounts` | Cuentas y sus apartados: CRUD, saldos, ajuste de saldo, archivar | saldo de apartado y totales por moneda |
| `categories` | CRUD, archivar, fusionar, categorías sugeridas y de sistema | — |
| `transactions` | Ingresos, gastos, pendientes, confirmación en lote | conversión a moneda base |
| `transfers` | Transferencias entre apartados: apartar, invertir, rescatar, entre cuentas, compra de dólares | cotización implícita |
| `investments` | Apartados de inversión: valuaciones, rendimientos y resumen | rendimiento por valuación |
| `cards` | Tarjetas, resúmenes, consumos (alta, edición y borrado), cuotas, pagos, cierre | ciclo de tarjeta, reparto de cuotas |
| `fixed` | Fijos y generación de pendientes | períodos que corresponden |
| `commitments` | Línea de tiempo de compromisos (solo lectura) | compromisos por mes |
| `budgets` | Presupuestos y consumo del mes | — |
| `goals` | Metas y apartados vinculados, simulación | cálculo de metas |
| `rates` | Cotizaciones: lectura, caché y descarga | — |
| `prices` | Catálogo de instrumentos y precios: búsqueda, caché y descarga desde los proveedores (iteración 15) | — |
| `dashboard` | Agrega "libre este mes", próximos 30 días y alertas | varias |
| `sync` | Al abrir la app: genera pendientes de fijos y resúmenes faltantes; desde la iteración 15, las valuaciones automáticas del mes anterior | `autoValuationsDue` |
| `feeds` | Conexiones con instituciones (Mercado Pago): OAuth, webhook, sincronización de respaldo, reservas y "Para revisar" | movimiento externo a movimiento, duplicados, límite diario |
| `prisma` | Cliente de Prisma compartido (global) | — |

### Convenciones de API

- Prefijo `/api/v1`; recursos en plural y en inglés (`/transactions`, `/cards/:id/statements`).
- Request y response validados con los esquemas Zod de `libs/contracts` (`nestjs-zod`); el mismo esquema genera la documentación OpenAPI.
- Montos como string decimal (`"18500.00"`), fechas como `YYYY-MM-DD`, períodos como `YYYY-MM`.
- Listados con paginación por cursor (`?cursor=&limit=`) y filtros por query string.
- Errores en formato Problem Details (RFC 9457): `{ type, title, status, detail, errors[] }`, con un `code` estable para la UI (`CARD_STATEMENT_CLOSED`, `VALIDATION_FAILED`, etc.).
- Escrituras que crean varias filas (consumo con cuotas, pago de resumen, sync) dentro de una transacción de base de datos.

### Endpoints principales

| Método y ruta | Caso de uso |
| --- | --- |
| `POST /auth/register`, `/auth/login`, `/auth/refresh`, `/auth/logout` | AUTH-01, 02 |
| `POST /sync` | Genera pendientes y resúmenes; se llama al abrir la app |
| `GET /dashboard?period=` | DAS-01 |
| `GET/POST /accounts`, `PATCH /accounts/:id` | CTA-01, 03 (cada cuenta trae sus apartados con saldo) |
| `POST /accounts/:id/pockets`, `PATCH /pockets/:id` | CTA-02, 07 |
| `GET /pockets/:id`, `GET /pockets/:id/transactions` | CTA-04 |
| `POST /pockets/:id/adjust` | CTA-06 |
| `GET/POST /transactions`, `PATCH/DELETE /transactions/:id` | MOV-01, 03, 04 |
| `POST /transactions/confirm` | MOV-05 (lote) |
| `POST /transfers` (con `intent`: `SAVE`, `INVEST`, `REDEEM`, `MOVE`) | MOV-02, CTA-05, INV-02 |
| `GET/POST /categories`, `PATCH /categories/:id`, `POST /categories/:id/merge` | CAT-01 a 05 |
| `GET /cards/:id/statements?from=&to=` | TAR-04 |
| `POST /cards/:id/charges`, `PATCH/DELETE /charges/:id` | TAR-02, 03, 11 |
| `GET /cards/:id/installments?active=true` | TAR-05 |
| `GET /cards/:id/installments?period=YYYY-MM` | TAR-05 (iteración 9): las cuotas del resumen de ese período |
| `POST /statements/:id/close`, `POST /statements/:id/payments` | TAR-07, 08 |
| `GET/POST /fixed`, `POST /fixed/:id/amounts` | FIJ-01, 02 |
| `GET /commitments?months=12` | COM-01, 02 |
| `GET /investments` | INV-05 |
| `POST /investments/valuations` (lote), `DELETE /valuations/:id` | INV-03, 04 |
| `GET/POST /goals`, `GET /goals/:id/projection?monthly=` | MET-01 a 04 |
| `GET /rates/latest` | Cotización vigente por tipo |
| `GET /health` | Despertar el servidor y monitoreo |

### Lógica de dominio

Todo lo que tiene una regla de la especificación es una función pura en `libs/domain`, con tests unitarios y sin acceso a base de datos ni a la fecha del sistema (el "hoy" se pasa como parámetro). Las principales:

- `statementPeriodFor(card, purchaseDate, overrides)`: a qué resumen cae una compra.
- `buildStatementDates(card, period)`: cierre y vencimiento por defecto de un período.
- `splitInstallments(total, count, startAt)`: montos de cada cuota, con el redondeo en la última.
- `duePeriods(fixed, from, to)`: períodos que un fijo debe generar.
- `commitmentsByMonth(input, months)`: compromisos por mes y moneda; única fuente del comprometido para Compromisos y el inicio.
- `freeThisMonth({ inAccounts, toCollect, toPay })`: libre del mes desde los saldos (iteración 6; reemplaza a la versión con `separatedThisMonth`). Sin las cuotas de los meses siguientes (ADR 0029).
- `goalProjection(goal, accumulated, today, monthly?)`: faltante, aporte mensual, ritmo y fecha estimada.
- `pocketBalance(initial, transactions, transfers, at?)` y `accountTotals(pockets)`: saldo de un apartado a una fecha y totales de la cuenta por moneda.
- `yieldFromValuation(balanceAt, value)`: rendimiento que genera una valuación.
- `investmentSummary(pocket, transfers, yields)`: invertido neto, valor actual, rendimiento acumulado y del último período.
- `holdingUnits(initialUnits, transfers, adjustments, at?)`: cantidad de una inversión vinculada a una fecha (iteración 15).
- `marketValue(units, price, currency)` y `unitsForAmount(amount, price)`: valor a precio de mercado y cantidad propuesta al invertir un monto.
- `termDepositValue(terms, at)`: valor de un plazo fijo a una fecha, con interés simple y tope en el vencimiento.
- `autoValuationsDue(pockets, today)`: qué apartados necesitan la valuación automática del mes anterior y con qué fecha.
- `priceBase(type)`: divisor del precio (100 en bonos y ONs, 1 en el resto); `marketValue` lo usa (iteración 16).
- `portfolioBreakdown(positions, rates)`: valor en moneda base, peso de cada posición, composición por tipo, por moneda y por cuenta (iteración 16).
- `portfolioHistory(balancesByMonth, investedByMonth, rates)`: valor e invertido a fin de cada mes en moneda base (iteración 16).
- `Money`: suma, resta, conversión y redondeo sobre decimal.js; nunca `number` para montos.

## Frontend

Angular en su última versión estable al iniciar (hoy, la [22](https://www.gitclear.com/open_repos/angular/angular/release/v22.0.6)), sin NgModules, con signals para el estado y organizado por feature. La landing y la app son la misma aplicación con dos modos de renderizado.

### Rutas y renderizado

| Ruta | Contenido | Renderizado |
| --- | --- | --- |
| `/` | Landing | Prerenderizada (estática) |
| `/ingresar`, `/registro` | Login y registro | Prerenderizadas |
| `/app` | Inicio ("Libre este mes") | Cliente, protegida por guard |
| `/app/movimientos` | Lista, filtros y búsqueda | Cliente |
| `/app/tarjetas`, `/app/tarjetas/:id` | Tarjetas, resumen, cuotas | Cliente |
| `/app/ahorros`, `/app/ahorros/inversiones`, `/app/metas/:id` | Ahorros e inversiones (pestañas Metas y ahorros, e Inversiones) y detalle de meta | Cliente |
| `/app/inversiones/actualizar` | "Actualizar valores" | Cliente |
| `/app/compromisos`, `/app/compromisos/fijos`, `/app/compromisos/para-confirmar` | Compromisos (pestañas Próximos meses, Fijos y Para confirmar) | Cliente |
| `/app/cuentas`, `/app/cuentas/:id`, `/app/reservas/:id`, `/app/categorias`, `/app/perfil`, `/app/mas` | Resto de las pantallas | Cliente |
| `/app/fijos`, `/app/pendientes`, `/app/inversiones` | Redirigen a su pestaña (iteración 10) | — |

La carga rápida no es una ruta: es una hoja inferior global que se abre desde el botón + o con Ctrl+K.

### Estructura

```
apps/web/src/app/
├── core/          # auth (servicio, guard, interceptor), cliente de API, sync, wake-up
├── layout/        # shell de la app: barra inferior, barra lateral, botón +
├── landing/       # páginas públicas
└── features/
    ├── dashboard/
    ├── quick-entry/     # carga rápida
    ├── transactions/
    ├── cards/
    ├── fixed/
    ├── commitments/
    ├── savings/         # ahorros + metas
    ├── investments/
    ├── budgets/
    └── settings/
```

Cada feature tiene sus rutas (carga diferida), sus componentes de página y un store.

### Estado y datos

- Un store por feature: un servicio con `signal`/`computed` y métodos que llaman a la API. Sin NgRx; no hace falta para una app de este tamaño.
- Lecturas con `httpResource` o `resource` cuando la pantalla depende de parámetros (mes, tarjeta).
- Después de una escritura se invalidan los recursos afectados (por ejemplo, un consumo nuevo recarga la tarjeta y el inicio).
- Formularios con Reactive Forms tipados, validados con los mismos esquemas Zod de `libs/contracts`.
- Change detection sin zone.js (zoneless) y `ChangeDetectionStrategy.OnPush` en todos los componentes.

### Diseño

- Tailwind con los colores de Hecho como tokens: `brand` (#00B99A), `ink` (#181818), `expense` (#FE8363), `pending` (#F9C558), `transfer` (#0590CB), `card` (#8B7FFF), `savings` (#7DE2F2), `muted` (#6D6D6D), más las variantes oscuras para texto chico (`brand-strong` #007A65).
- Modo oscuro con la clase `dark` y tokens redefinidos.
- Tipografías autoalojadas: Uncut Sans para la interfaz y JetBrains Mono para montos y fechas, con `font-variant-numeric: tabular-nums`.
- Íconos con `lucide-angular`.
- Angular CDK para overlay, diálogo, hoja inferior, foco y accesibilidad.
- Manifest web con el ícono de platin, para agregar la app a la pantalla de inicio del celular (sin modo offline).

### Componentes base (`libs/web-ui`)

| Componente | Uso |
| --- | --- |
| `pl-button` | Primario (tinta), secundario, fantasma, ícono |
| `pl-chip` | Categorías y filtros, con estado seleccionado |
| `pl-money` | Muestra un monto con moneda, signo, color y modo "ocultar montos" |
| `pl-amount-keypad` | Teclado numérico de la carga rápida |
| `pl-bottom-sheet` | Hoja inferior sobre el CDK |
| `pl-segmented` | Selector tipo Gasto / Ingreso / Transferencia |
| `pl-select` | Reemplaza a todo `<select>`: combobox con búsqueda, ícono y color por opción, texto secundario, grupos, teclado y ARIA de combobox; overlay del CDK en escritorio y hoja inferior en celular; integra con Reactive Forms (`ControlValueAccessor`) |
| `pl-pocket-select` | `pl-select` preconfigurado: apartados agrupados por cuenta, con moneda y saldo |
| `pl-category-select` | `pl-select` preconfigurado: categorías con ícono y color, filtradas por tipo |
| `pl-date-field` | Reemplaza a todo `<input type="date">`: calendario propio en español, atajos Hoy y Ayer, límites mínimo y máximo, teclado; `ControlValueAccessor` con `LocalDate` |
| `pl-icon-picker`, `pl-color-picker` | Elección de ícono (lista curada de Lucide) y color (tokens de la paleta) para categorías y cuentas |
| `pl-progress` | Barra y anillo de progreso |
| `pl-stacked-bar` | Barra de reparto (gastado, comprometido, libre) |
| `pl-list-item` | Fila de movimiento, compromiso o apartado |
| `pl-empty-state` | Pantalla vacía con guía de qué cargar |

### Componentes y patrones de la iteración 4

| Pieza | Uso |
| --- | --- |
| `PlanStore.can(feature)` y `PlanStore.remaining(resource)` | Saber antes de actuar si algo está incluido y cuánto queda del límite (PLN-07) |
| Directiva `plPlanGate` | Se pone sobre un botón, opción o acceso: si el plan no lo permite, agrega la marca del plan, cambia el click por la hoja del plan y anuncia el bloqueo a lectores de pantalla. El interceptor de errores de plan queda como red de seguridad |
| `pl-plan-badge` | La marca "Pro" (o el nombre del plan que lo incluye) |
| `pl-usage` | "2 de 2 cuentas" junto a los botones de crear |
| `pl-category-select` con `allowCreate` | Agrega "+ Nueva categoría" al final; abre el formulario de categoría en una hoja encima y devuelve la creada (CAT-06) |
| `pl-currency-select` | Muestra solo las monedas activadas del usuario, o solo ARS y USD con `cardOnly` |
| `HomeShortcuts` | Accesos del inicio, con modo edición para elegir y ordenar (arrastrar en escritorio, botones subir y bajar en celular). Desde la iteración 7: grilla de 4 sin tarjetas, ícono Lucide en `ink` dentro de un círculo de 48 px con borde `line`, nombre debajo; sin colores por acceso (ver `docs/mockups/inicio-v2/Accesos.dc.html`) |

### Componentes y patrones de la iteración 5

| Pieza | Uso |
| --- | --- |
| Modo "Invertir" en la carga rápida | Cuarto segmento junto a Gasto, Ingreso y Transferencia; reutiliza la lógica de `move-sheet` (dos montos entre monedas) con el destino limitado a apartados de inversión y "+ Nueva inversión" |
| Hoja de ajuste por tipo | Título, explicación y atajos según el tipo del apartado (CTA-06); los textos viven en el archivo de textos de cuentas |
| `pl-date-field` sin `max` | Solo en la carga y edición de ingresos y gastos; debajo muestra "Programado" cuando la fecha es posterior a hoy |
| `pl-chart-tooltip` | Tooltip común a todos los gráficos (DAS-06): sigue al mouse, aparece al enfocar cada barra o punto con teclado (cada uno es enfocable y tiene `aria-label` con etiqueta y monto) y al tocar en celular; muestra el monto con `pl-money`, así respeta "ocultar montos" |

### Componentes y patrones de la iteración 6

| Pieza | Uso |
| --- | --- |
| Textos "reserva" | Todo texto de la interfaz que decía "apartado" pasa a "reserva" o a "saldo de la cuenta"; los textos viven en el archivo de textos de cada feature |
| `pl-account-select` | Reemplaza a `pl-pocket-select` donde se elige dónde cae un ingreso, un gasto, un fijo o un pago: lista cuentas (una opción por moneda: "Galicia", "Galicia · USD") con su saldo |
| `pl-pocket-select` | Queda solo para elegir reservas (metas, invertir, ingresar, retirar) |
| Detalle de reserva | Botones "Ajustar saldo" (hoja con "Ingresar desde una cuenta" y "Ajustar saldo" o "Actualizar valor") y "Retirar"; sin Apartar, Invertir ni Rescatar |
| Carga rápida compacta | Monto, motivo siempre visible, una fila deslizable de categorías con "Más" al final, cuenta y fecha como chips, teclado más bajo; entra en 360 × 640 sin scroll |
| `HomeFree` | El inicio muestra el libre y debajo la cuenta: en tus cuentas, + por cobrar, − a pagar este mes. La barra reparte "en tus cuentas + por cobrar" entre a pagar y libre. Gastado y ahorrado del mes van como datos aparte |

### Componentes y patrones de la iteración 7

| Pieza | Uso |
| --- | --- |
| `HomeFreeCard` | Reemplaza a `HomeFree`: "Te quedan para gastar este mes", el libre, el por día, la barra (para pagar en `pending`, tarjeta en `card`, libre en `brand`) y tres filas con nombre y monto; "Para pagar este mes" abre una hoja con `toPayItems` |
| `HomeAlerts` | Una línea por aviso que aplica (pendientes, cotización, valuaciones), en `pending-soft` |
| `HomeRecentMovements` | Los últimos movimientos con `movement-row`, sin íconos de categoría en celular; tocar abre `movement-sheet` |
| `HomeAccounts` | Cuentas con lo que tienen para gastar, lo que pagan este mes, "todo alcanza" o "te faltan $ X" (en `expense-ink`), y sus próximos pagos |
| `HomeGoals` | Metas activas con barra de avance en `brand` y ritmo |
| `HomeMonth` | Entraron, gastaste y separaste del período |
| Layout del inicio | Celular: una columna en el orden de DAS-07. Escritorio (`lg`): grilla de 3 columnas; la tarjeta del libre ocupa 2 y avisos más accesos 1; abajo movimientos, cuentas, y metas con el mes. Se apila por debajo de `lg` |
| `pl-category-select` en la carga rápida | Reemplaza la fila de chips y el chip "Más": mismo componente y apariencia que en fijos y consumos, con `allowCreate` y recientes primero |

### Componentes y patrones de la iteración 8

| Pieza | Uso |
| --- | --- |
| Modo "Escribir" en la carga rápida | Botón junto al teclado que cambia a un campo de texto; Enter o "Listo" interpreta con `parseTextEntry` y completa el formulario; los errores usan los mismos textos que el bot (un archivo de textos compartido en `libs/contracts`) |
| `pl-alias-input` | Campo de chips para los "Nombres para escribir" de cuentas y tarjetas |
| Pestaña "Reglas" en Categorías | Lista de reglas con búsqueda, alta, edición y borrado; en el detalle de una categoría, sus reglas |
| Perfil › Telegram | Estado del vínculo, "Vincular" (enlace y código con su vencimiento), "Desvincular" y los mensajes no entendidos con borrar uno o todos |
| Módulo `telegram` de Nest | `TelegramController` (webhook), `TelegramUpdatesService` (idempotencia y ruteo), `BotDraftsService`, `BotCommandsService`, `TelegramClient` (llamadas a la API de Telegram, reemplazable en tests) y los textos del bot en un archivo propio |

### Componentes y patrones de la iteración 10

| Pieza | Uso |
| --- | --- |
| Barra lateral (`Shell`) | Seis secciones de `NAV_LINKS` y un pie con Administración, el acceso al perfil (avatar con iniciales, nombre y "Perfil y ajustes") y dos botones de ícono con `aria-label`: ocultar montos y modo oscuro (`ThemeService.toggle`) |
| `PendingCount` | Servicio de raíz con la cantidad para confirmar; lo usan la barra lateral, "Más" y la pestaña. Se muestra en `pending` con texto `ink`, "99+" desde 100 |
| `pl-section-tabs` | Pestañas que son enlaces (`routerLink` + `routerLinkActive`, `aria-current="page"`), con el aspecto de `pl-segmented`, contador opcional y marca de plan (`plPlanGate`). Va en `apps/web/src/app/layout/`, porque usa el router y los planes |
| `CommitmentsSection`, `SavingsSection` | Título, bajada y `pl-section-tabs` arriba de un `router-outlet`. Las páginas hijas pierden su `h1` y conservan sus acciones (por ejemplo "+ Nuevo fijo") |
| Próximos meses en escritorio | Desde `lg`, lista de meses (un botón por mes, `aria-pressed`) y el detalle del elegido al lado; por debajo de `lg`, el acordeón de hoy |
| Perfil y ajustes | `ProfileHeader` (nombre con edición en el lugar), Monedas y cotización con guardado al cambiar, `PlanSummary` compacto, Personalización, `SignInMethods` con "Definir" que abre el campo, `IntegrationsCard` (Telegram y Mercado Pago, una fila por app armada desde una lista de integraciones); en escritorio, dos columnas desde `lg` |
| Ancho en escritorio | El `main` del shell se abre a `max-w-6xl` para el inicio, Compromisos, Ahorros e inversiones y el perfil; el resto sigue en `max-w-3xl` |
| Texto rojo chico | `expense-ink` (zona peligrosa, "Desvincular"); `expense` queda para bordes y fondos |

### Componentes y patrones de la iteración 11

| Pieza | Uso |
| --- | --- |
| `HomeFreeCard` | Barra de lo que tuviste en el mes con ya pagaste (`expense`), reservaste (`savings`), para pagar (`pending`) y libre (`brand`). Con libre negativo, la barra se escala al total de lo que fue, una marca vertical en `ink` donde terminaba lo que tenías y el exceso a rayas en `expense-ink` con "Te pasaste $ X". Filas de DAS-05 con ⓘ y ›; las filas que valen 0 y son opcionales no se muestran |
| `IncomeSheet` | Ingresos cobrados y por cobrar del período, con fecha, cuenta y monto |
| `MonthSummarySheet` | El resumen del mes: grupos que se abren con sus movimientos; tocar un movimiento abre su edición |
| `HomeAccounts` | Una sola `pl-card` con una sección por cuenta separada por un divisor (`border-line`); "Ver los N pagos" al pie |

### Componentes y patrones de la iteración 12

Sin cambios de backend ni de esquema: la landing sigue prerenderizada y sin pedidos a la API.

| Pieza | Uso |
| --- | --- |
| `landing.texts.ts` | Todos los textos nuevos de LAN-03, incluidos los mensajes de la conversación |
| `LandingChat` | La sección del chat: texto, pasos, canales y la conversación. Los mensajes son una lista de `{ from: 'me' \| 'platin', parts, buttons? }`; los botones son de muestra (`aria-hidden`, sin acción) y la conversación entera tiene un resumen en texto para lectores de pantalla |
| Aparición de los mensajes | `IntersectionObserver` (solo en el navegador, después de hidratar) que agrega una clase por mensaje con un retraso escalonado; con `prefers-reduced-motion` o sin JavaScript, los mensajes se ven desde el principio |
| Tarjeta "¿Me alcanza para pagar todo?" | Reemplaza a la de reservas; filas con borde en tinta y una pastilla de estado (`brand` para "todo alcanza", `coral` para "te faltan") |
| `/planes` | Suma "Carga por mensaje (Telegram)" como incluida en todos los planes |

### Componentes y patrones de la iteración 13

| Pieza | Uso |
| --- | --- |
| `OnboardingShell` | Barra de progreso de 4 segmentos (`role="progressbar"`), "Volver", el contenido del paso y el pie con "Seguir" y "Saltear este paso"; en escritorio, una columna centrada de 560 px |
| `AccountsStep` | Chips de cuentas (`aria-pressed`), una fila por cuenta elegida con su saldo de hoy (`pl-money-input`), "+ Saldo en otra moneda" y el acceso a reservas |
| `CardsStep` y `CardChargesStep` | El formulario de tarjeta de siempre en modo compacto; al guardar, la hoja "¿Querés cargar tus consumos actuales?"; las compras ya empezadas en una lista con alta rápida |
| `FixedStep` | Chips de fijos comunes; cada elegido con monto, día y cuenta o tarjeta, y la nota "Ya pasó este mes" con su botón |
| `FreeStep` | El libre del mes con `freePerDay`, el desglose corto y los próximos pasos |
| `OnboardingResumeCard` | En el inicio, arriba de todo: progreso, lo que falta, "Seguir configurando" y "Ahora no" |

### Componentes y patrones de la iteración 14

Sin mockups propios: siguen el patrón de Perfil › Telegram y de los avisos del inicio.

| Pieza | Uso |
| --- | --- |
| Perfil › Mercado Pago | Estado y cuenta de platin conectada, "Conectar" o "Desconectar" (con confirmación), "Volvé a conectar" si corresponde, la lista de reservas con su selector de reserva de platin, "Para revisar" con el motivo y la acción de cada uno, y el uso del día con la marca del plan (PLN-07) |
| `FeedAccountSheet` | Al volver de Mercado Pago: elegir una cuenta de tipo billetera o "Crear Mercado Pago", y después la oferta de ajustar el saldo |
| `UncategorizedNotice` | Aviso del inicio "N movimientos para categorizar", junto al de "Para confirmar", que lleva a Movimientos con el filtro |
| Marca de canal en `pl-list-item` | La misma marca chica de Telegram, con el ícono de Mercado Pago, en Movimientos y en el detalle |
| Acciones del detalle de un movimiento de Mercado Pago | "Es una transferencia mía", "Es el pago de una tarjeta" y, si está vinculado, "También llegó de Mercado Pago" con "No es el mismo" |
| Módulo `feeds` de Nest | `FeedsController` (connect, callback, ajustes), `FeedWebhookController`, `FeedIngestService` (lo comparten webhook y sync), `FeedTokenCipher` (AES-256-GCM con `node:crypto`), `FeedProviderRegistry` y `MercadoPagoProvider` |

### Componentes y patrones de la iteración 16

Sin mockups propios: siguen las pantallas de Inversiones y del detalle de la cuenta.

| Pieza | Uso |
| --- | --- |
| `pl-donut` (`libs/web-ui`) | Anillo SVG con segmentos por valor, con los colores de `pl-stacked-bar`, el total al centro y la leyenda con porcentajes. Cada segmento tiene un `aria-label` con nombre y porcentaje |
| `pl-line-chart` (`libs/web-ui`) | Línea SVG de hasta 13 puntos con una segunda serie punteada (invertido) y `pl-chart-tooltip` al tocar o pasar por un punto |
| `PortfolioRow` | La fila "Cartera" del detalle de la cuenta: valor por moneda, cantidad de posiciones y rendimiento. Reemplaza a las reservas de inversión en la lista de reservas |
| `PortfolioCard` | Tarjeta por cuenta en Inversiones: nombre, valor, rendimiento y barra de composición por tipo. Reemplaza a la lista de posiciones |
| `PortfolioPage` | `/app/cuentas/:id/cartera` y `/app/ahorros/inversiones/cartera`: encabezado con valor y rendimiento, dona por tipo, reparto por moneda, evolución, reparto por cuenta (solo en la de todas) y posiciones con barra de peso. "+ Nueva inversión" abre el formulario de reserva con el tipo inversión y la cuenta elegidos |
| Fila de posición | Símbolo, "cantidad × precio" (en bonos y ONs, "VN × precio c/100"), valor, peso y rendimiento; lleva al detalle de la reserva |
| Selector de instrumento | Cada resultado con su precio y la fecha ("$ 20,615519 al 27/11") |
| Alta vinculada | En el formulario de reserva, con un instrumento elegido, "Cantidad" y "Cuánto pagaste (opcional)" en lugar de "Saldo de hoy"; abajo, el valor de hoy calculado en vivo |
| `PayoutSheet` | "Cobro de renta o amortización" en el detalle de un bono u ON: monto, cuenta destino y fecha |

### Componentes y patrones de la iteración 18

Sin cambios de backend ni de esquema. La landing sigue prerenderizada; el único pedido a la API es el de los planes, después de hidratar.

| Pieza | Uso |
| --- | --- |
| `landing.texts.ts` | Todos los textos de LAN-04: hero, inversiones, agente, las dos pestañas de integraciones, planes y cierre |
| `LandingHeroChat` | La caja del hero: la conversación de ejemplo, el campo (un enlace al registro con el aspecto de un campo, no un `<input>` que no hace nada) y las tres preguntas sugeridas como enlaces a `#agente` |
| `LandingInvestments` | La cartera de ejemplo: dona en SVG con `role="img"` y su `aria-label` con los porcentajes; filas con borde en tinta y los colores de `brand`, `card`, `pending` y `savings` para cada tipo |
| `LandingAgent` | Pestañas Cargar e Importar resumen; cada conversación es una lista como la de `LandingChat`, con su resumen en texto para lectores de pantalla. La tarjeta de propuesta y la tabla del resumen son de muestra (`aria-hidden`) |
| `LandingIntegrations` | `role="tablist"` con dos pestañas; la de Telegram reutiliza `LandingChat`. Los mensajes de cada pestaña aparecen la primera vez que se muestra, con el mismo `IntersectionObserver` de la iteración 12 |
| `LandingPlans` | Lo que hoy muestra `/planes`, como sección de la landing: lee `GET /plans` después de hidratar, con un esqueleto mientras llega y el prerender sin planes. Si la API no responde, un enlace "Ver los planes en la app" |
| `/planes` | Redirige a `/#planes`, para los enlaces que ya existen (Mercado Pago en el perfil, la hoja de límite, enlaces compartidos) |

## Auth y seguridad

Auth propio con dos tokens: un JWT de acceso corto que vive en memoria y un refresh token largo en una cookie httpOnly, rotado en cada uso. Como Vercel reenvía `/api/*` a Render, la cookie es del mismo dominio que la app y no depende de cookies de terceros.

### Tokens

| Token | Dónde vive | Duración | Detalle |
| --- | --- | --- | --- |
| Acceso (JWT) | Memoria del front (signal) | 15 minutos | Va en `Authorization: Bearer`; contiene solo `sub` (userId) |
| Refresh | Cookie `httpOnly`, `Secure`, `SameSite=Lax`, `Path=/api/v1/auth` | 30 días | Opaco; en la base se guarda solo su hash |

- **Rotación**: cada `POST /auth/refresh` revoca el token usado y emite uno nuevo de la misma familia. Si llega un token ya revocado, se revoca toda la familia (posible robo) y hay que volver a ingresar.
- **Al abrir la app**: el front llama a `/auth/refresh`; si funciona, la sesión sigue sin pedir contraseña.
- **Interceptor HTTP**: ante un 401, intenta un refresh una sola vez y reintenta el pedido; si falla, manda a `/ingresar`.
- **Contraseñas**: hash con argon2id; mínimo 10 caracteres.
- **Logout**: revoca la familia y borra la cookie.

### Aislamiento por usuario

- Un guard global exige JWT en todo salvo `/auth/*` y `/health`.
- El `userId` sale siempre del token (decorador `@CurrentUser()`), nunca del body ni de la URL.
- Todo servicio filtra por `userId` en cada consulta; acceder a un recurso de otro usuario devuelve 404, no 403, para no revelar que existe.
- Un test e2e por módulo verifica que el usuario B no puede leer ni modificar datos del usuario A.

### Ingreso con proveedores externos

Cada proveedor es una implementación de una misma interfaz, y el flujo OAuth vive entero en el backend: termina emitiendo la misma sesión (refresh token en cookie) que el login con contraseña, así que el resto de la app no cambia. Por ahora se implementa Google; Facebook y Apple se suman agregando su clase y sus variables de entorno.

```prisma
enum AuthProvider { GOOGLE FACEBOOK APPLE }

// En User: passwordHash pasa a ser opcional (String?).

model AuthIdentity {
  id             String       @id @default(uuid()) @db.Uuid
  userId         String       @db.Uuid
  provider       AuthProvider
  providerUserId String       // "sub" del id_token: estable aunque cambie el email
  email          String?
  createdAt      DateTime     @default(now())
  lastUsedAt     DateTime?
  @@unique([provider, providerUserId])
  @@unique([userId, provider])        // un vínculo por proveedor y usuario
}
```

Piezas del backend (módulo `auth`):

- `OAuthProvider`: `buildAuthorizationUrl({ state, codeChallenge, nonce, redirectUri })` y `exchangeCode({ code, codeVerifier, nonce, redirectUri })`, que devuelve `{ providerUserId, email, emailVerified, name }`.
- `GoogleProvider` con la librería `openid-client`: descubrimiento OIDC, PKCE y verificación del `id_token` (firma, audiencia, emisor y `nonce`). Scopes: `openid email profile`, los básicos que Google no obliga a verificar ([Google](https://support.google.com/cloud/answer/15549945?hl=es)).
- `OAuthProviderRegistry`: un proveedor está habilitado solo si sus variables de entorno están definidas. `GET /auth/providers` (público) devuelve los habilitados y el front dibuja los botones a partir de esa lista.

Flujo:

1. El botón "Continuar con Google" navega (navegación completa, no un pedido XHR) a `/api/v1/auth/oauth/google/start?returnTo=/app`.
2. La API genera `state`, el verificador PKCE y un `nonce`; los guarda en una cookie firmada `oauth_tx` (httpOnly, Secure, `SameSite=Lax`, `Path=/api/v1/auth/oauth`, 10 minutos) y redirige a Google.
3. Google vuelve a `GET /api/v1/auth/oauth/google/callback?code=&state=`. La API compara el `state` con la cookie, canjea el código, verifica el `id_token` y borra la cookie.
4. Resuelve el usuario con la regla "Ingreso con proveedores" de la especificación: identidad existente, cuenta nueva, o error `ACCOUNT_EXISTS_LINK_REQUIRED` si el email ya tiene cuenta. Aplica las reglas de suspensión y registro cerrado.
5. Emite la sesión igual que `POST /auth/login` (cookie de refresh) y redirige a `/auth/listo?returnTo=/app`. Esa página del front llama a `/auth/refresh`, obtiene el token de acceso y navega. Ningún token viaja en la URL.
6. Cualquier error redirige a `/ingresar?error=<CODE>` y la pantalla de ingreso muestra el mensaje.

Vincular desde el perfil: como una navegación completa no lleva el token de acceso, el front pide antes `POST /auth/oauth/:provider/link-ticket` (autenticado), que devuelve un ticket de un solo uso válido por 60 segundos, y navega a `/start?mode=link&ticket=...`. `/start` exige además que la cookie de refresh de ese navegador (su path `/api/v1/auth` cubre `/auth/oauth`) sea una sesión viva del mismo usuario del ticket; si no, `LINK_SESSION_MISMATCH`. Así, un link con el ticket de otra persona no vincula nada (CSRF de vinculación, hallazgo F04 del informe de seguridad). El callback vincula la identidad a ese usuario en lugar de iniciar sesión.

| Método y ruta | Caso de uso |
| --- | --- |
| `GET /auth/providers` | AUTH-06 (botones habilitados) |
| `GET /auth/oauth/:provider/start`, `GET /auth/oauth/:provider/callback` | AUTH-06 |
| `POST /auth/oauth/:provider/link-ticket` | AUTH-07 (vincular) |
| `GET /auth/identities`, `DELETE /auth/identities/:id` | AUTH-07 (rechaza con `LAST_SIGN_IN_METHOD` si es el último) |
| `POST /auth/password` | AUTH-08 (solo si la cuenta no tiene contraseña) |

Direcciones y entornos:

- La dirección de retorno se arma con la variable `PUBLIC_APP_URL`, no con el host del pedido: `https://<app>.vercel.app/api/v1/auth/oauth/google/callback` en producción y `http://localhost:4200/api/v1/auth/oauth/google/callback` en local (por el proxy del front). Las dos se registran en Google Cloud.
- Variables nuevas: `PUBLIC_APP_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` y `OAUTH_COOKIE_SECRET`.
- Todas las respuestas de `/auth/*` llevan `Cache-Control: no-store`: Vercel respeta las cabeceras de caché del origen en los reenvíos ([Vercel](https://vercel.com/docs/rewrites)) y una respuesta de autenticación nunca debe quedar cacheada.

Para sumar después:

- **Facebook**: su ingreso web no es OIDC estándar; su clase pide el perfil a la Graph API. Puede no devolver email: en ese caso el front pide el email en un paso extra antes de crear la cuenta.
- **Apple**: no acepta `localhost` como dirección de retorno, así que en local se prueba con un túnel HTTPS ([Better Auth](https://better-auth.com/docs/authentication/apple)). Vuelve con un POST (`response_mode=form_post`), por lo que su cookie `oauth_tx` necesita `SameSite=None`. El client secret es un JWT que la API firma en el momento con la clave `.p8`, sin renovarlo a mano. Entrega nombre y email solo en el primer ingreso y el email puede ser un relay privado de Apple.

### Protecciones adicionales

- Rate limiting con `@nestjs/throttler`: estricto en `/auth/*` (por ejemplo, 5 intentos por minuto por IP), general en el resto. La IP sale de `CLIENT_IP_HEADER` (`x-vercel-proxied-for`, que el cliente no puede falsificar) y, si falta, de `X-Forwarded-For` confiando solo en `TRUST_PROXY_HOPS` saltos, nunca en toda la cadena.
- `helmet` para cabeceras de seguridad en la API, y `Cache-Control: no-store` en todas sus respuestas salvo `/plans` y `/health`.
- La web recibe sus cabeceras desde `vercel.ts`: CSP (`default-src 'self'`, `frame-ancestors 'none'`, `object-src 'none'`, `base-uri` y `form-action` propios, `connect-src` con la URL de Render para el wake-up), `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy` y `Permissions-Policy`. `script-src` admite `'unsafe-inline'` porque las páginas prerenderizadas llevan scripts inline y el `autoCsp` de Angular todavía no funciona junto con el prerender.
- El origen en Render solo acepta pedidos que traen la cabecera secreta que agrega Vercel, salvo `/health` ([restringir el origen a Vercel](https://vercel.com/docs/rewrites)).
- CORS cerrado: solo el dominio de la app, y solo para `/health` (el resto llega por el mismo origen).
- Secretos solo en variables de entorno; nunca en el repo.
- Recuperación de contraseña por email queda para la segunda tanda (requiere un proveedor de email, por ejemplo Resend).

## Cotizaciones

La fuente es [DolarApi](https://dolarapi.com/docs/argentina/operations/get-dolar-bolsa): gratuita, de código abierto y con oficial, blue y MEP (que la API llama "bolsa"). Reemplaza a open.er-api.com, que solo da una cotización tipo oficial.

| Tipo en platin | Endpoint de DolarApi |
| --- | --- |
| `OFICIAL` | `GET /v1/dolares/oficial` |
| `BLUE` | `GET /v1/dolares/blue` |
| `MEP` | `GET /v1/dolares/bolsa` |
| Todos en un pedido | `GET /v1/dolares` |

Cada respuesta trae `compra`, `venta`, `casa`, `nombre`, `moneda` y `fechaActualizacion`.

Cómo se usan:

1. El módulo `rates` pide `GET /v1/dolares` (un solo pedido) cuando no hay cotización del día o la última tiene más de una hora, y hace upsert de oficial, blue y MEP en `ExchangeRate` por fecha y tipo.
2. Se dispara desde `POST /sync` y desde `GET /rates/latest`; no hay cron.
3. Si la API falla, se usa la última cotización guardada y la respuesta incluye `stale: true` con su fecha, para que la UI lo avise.
4. Al registrar un movimiento en una moneda distinta a la base, se congela en `rateToBase` la cotización de esa fecha del tipo elegido por el usuario. Si no hay de esa fecha exacta (fin de semana, feriado), se usa la anterior más cercana.
5. Para valuar se usa el precio de **venta** (lo que costaría comprar esos dólares hoy); queda como pregunta abierta por si se prefiere compra o promedio.
6. Las transferencias entre monedas no usan la API: la cotización es la que resulta de los dos montos que carga el usuario.
7. El cliente HTTP de cotizaciones queda detrás de una interfaz (`RateProvider`), así se puede cambiar de fuente sin tocar el resto.

Para cargar movimientos con fechas viejas hace falta histórico; DolarApi deriva esos datos a ArgentinaDatos. Queda en el backlog evaluarlo; mientras tanto, la cotización se puede corregir a mano en el movimiento.

**Otras monedas (iteración 4).** `GET /v1/cotizaciones` de DolarApi devuelve en un pedido la cotización oficial del dólar, el euro, el real, el peso chileno y el peso uruguayo, cada una con `moneda`, `casa`, `compra` y `venta` ([DolarApi](https://dolarapi.com/v1/cotizaciones)). El módulo `rates` la pide junto con `/v1/dolares` y guarda las de EUR, BRL, CLP y UYU con tipo `OFICIAL`. Las cotizaciones de monedas chicas (el peso chileno vale menos de 2 pesos) necesitan los 6 decimales que ya tiene la columna.

## Precios de inversiones

Tres fuentes gratuitas, cada una con lo que hace bien (ADR 0040). El módulo `prices` las usa a través de la interfaz `PriceProvider`, con un registro que elige la implementación por `Instrument.source`:

```ts
abstract class PriceProvider {
  abstract readonly source: PriceSource;
  /** Lista completa para el catálogo (una vez por día). */
  abstract catalog(): Promise<CatalogItem[]>;
  /** Últimos precios de los instrumentos pedidos, agrupando en la menor cantidad de pedidos. */
  abstract latest(instruments: Instrument[]): Promise<FetchedPrice[]>;
  /** Precio de cierre en una fecha (o el anterior más cercano), para la valuación de fin de mes. */
  abstract at(instrument: Instrument, date: LocalDate): Promise<FetchedPrice | null>;
}
```

| Fuente | Instrumentos | Endpoints | Frescura |
| --- | --- | --- | --- |
| [Data912](https://data912.com) | `CEDEAR`, `STOCK`, `BOND`, `CORPORATE_BOND` | `GET /live/arg_cedears`, `GET /live/arg_stocks`, `GET /live/arg_bonds`, `GET /live/arg_corp` (catálogo y precios); `GET /historical/cedears/{ticker}`, `GET /historical/stocks/{ticker}`, `GET /historical/bonds/{ticker}` | Se vuelve a pedir si el último tiene más de una hora (la fuente cachea unas 2 horas y no es tiempo real) |
| [ArgentinaDatos](https://argentinadatos.com/docs/) | `MUTUAL_FUND` | `GET /v1/finanzas/fci/{categoria}/ultimo` por categoría (`mercadoDinero`, `rentaFija`, `rentaVariable`, `rentaMixta`, `retornoTotal`; `otros` son cuentas remuneradas y no entra); `GET /v1/finanzas/fci/{categoria}/{AAAA}/{MM}/{DD}` para fechas pasadas | Un valor por día hábil; se vuelve a pedir si el guardado es de un día hábil anterior al de hoy |
| [CoinGecko](https://docs.coingecko.com) | `CRYPTO` | `GET /simple/price?ids=…&vs_currencies=usd` (precios), `GET /coins/markets` (catálogo, primeras 250 por capitalización), `GET /coins/{id}/history` | Más de una hora |

Cómo se usan:

1. **Catálogo.** Una vez por día (al primer `GET /instruments` o `POST /sync` del día) se baja la lista de cada fuente y se hace upsert en `Instrument`. Lo que no vino se marca `active = false`, salvo que esté vinculado a un apartado. Los FCI cuyo último valor tiene más de 10 días hábiles no entran.
2. **Precios.** En `GET /investments` y `POST /sync` se juntan los instrumentos vinculados del usuario que necesitan precio nuevo y se piden en lote a cada fuente; el resultado se guarda en `InstrumentPrice` por fecha.
3. **Fallas.** Cada fuente es independiente (`Promise.allSettled`): si una falla, sus instrumentos usan el último precio guardado y `pricing.stale` es `true` con su `priceDate`. Sin ningún precio guardado, el apartado se muestra con su saldo y `mode: 'MARKET'` con `price: null`.
4. **Sin float.** Las tres devuelven números JSON; se citan antes de `JSON.parse` con el mismo helper que usa `rates` (que pasa a `common/`).
5. **Moneda.** Data912 da cada CEDEAR o acción en pesos (`AAPL`), dólares MEP (`AAPLD`) y cable (`AAPLC`) como tickers distintos, sin decir la moneda: se deduce comparando precios. ArgentinaDatos tampoco la informa: sale del nombre del fondo. CoinGecko se pide siempre en USD. Detalle en `docs/adr/0041-inversiones-con-precio-implementacion.md`.
6. **Pedidos con tiempo límite** de 5 segundos, como las cotizaciones. Ningún pedido a un proveedor bloquea una escritura del usuario.
7. **Bonos y ONs (iteración 16).** Cotizan cada 100 de valor nominal: valor = nominales × precio ÷ 100 (`priceBase(type)` en `libs/domain`: 100 para `BOND` y `CORPORATE_BOND`, 1 para el resto). Su moneda sale de la misma regla que los CEDEARs. El histórico solo existe para los tickers en pesos.
8. **Precio en el catálogo (iteración 16).** La descarga del catálogo guarda también el precio que trae cada fila en `InstrumentPrice` (el `c` de Data912, el `vcp` de ArgentinaDatos ÷ 1.000, porque es el valor de mil cuotapartes (ADR 0052), el `current_price` de `/coins/markets`). Así el buscador muestra precio sin pedidos extra.

## Infraestructura y deploy

Tres servicios gratuitos conectados por Vercel como único punto de entrada; un push a `main` despliega todo después de pasar el CI.

_Diagrama: Navegador → Vercel (HTTPS, mismo dominio) → Render por /api/* con la cabecera secreta; Render → Neon (Prisma) y → DolarApi (cotizaciones). Al abrir la app, el navegador llama directo a GET /health de Render para despertarlo._

El servidor gratuito de Render tarda alrededor de un minuto en despertar ([Render](https://render.com/docs/free)). Al abrir la app, el front llama directo a `/health` y muestra "Despertando el servidor" hasta que responde; recién ahí hace `refresh` y `sync` por `/api`. Así el primer pedido real no queda colgado detrás del arranque.

### Servicios

| Servicio | Qué corre | Configuración clave |
| --- | --- | --- |
| [Vercel](https://vercel.com/docs/rewrites) | Build de `apps/web` (salida estática) | `vercel.json` con rewrite de `/api/:path*` a Render y transform que agrega `x-origin-secret`; sin caché en `/api` |
| [Render](https://render.com/docs/free) | `apps/api` como Web Service gratuito, desplegado desde su Dockerfile | Comando de inicio: `prisma migrate deploy && node dist/main.js`; health check en `/health` |
| [Neon](https://neon.com/pricing) | Postgres | Dos cadenas de conexión: con pooler para la app y directa para migraciones |

### CI con GitHub Actions

En cada pull request y push a `main`:

1. `pnpm install` con caché.
2. `nx affected -t lint typecheck test build`: solo lo que cambió.
3. Tests e2e de la API contra un Postgres en contenedor de servicio.

Vercel y Render despliegan solos al hacer push a `main` (integración con GitHub). Cada pull request genera una preview de la landing en Vercel; no hay entorno de preview para la API, así que la app logueada se prueba en local.

### Variables de entorno

| Variable | Dónde | Para qué |
| --- | --- | --- |
| `DATABASE_URL` | Render | Conexión con pooler de Neon (runtime) |
| `DIRECT_URL` | Render, local | Conexión directa de Neon (migraciones) |
| `JWT_ACCESS_SECRET` | Render | Firma de tokens de acceso |
| `REFRESH_TOKEN_PEPPER` | Render | Hash de refresh tokens |
| `ORIGIN_SECRET` | Render y Vercel | Cabecera secreta que solo agrega Vercel. Obligatoria en producción, salvo `ALLOW_DIRECT_ACCESS=true` |
| `ALLOW_DIRECT_ACCESS` | VPS | `true` para producción sin Vercel adelante (sin `ORIGIN_SECRET`) |
| `CLIENT_IP_HEADER` | Render | Cabecera con la IP real que el proxy de borde siempre pisa (`x-vercel-proxied-for`; `x-vercel-forwarded-for` a veces conserva un valor falso). El rate limiting la prefiere: Vercel reenvía tal cual el `X-Forwarded-For` que manda el cliente |
| `TRUST_PROXY_HOPS` | Render, VPS | Cantidad de entradas desde la derecha de `X-Forwarded-For` hasta la del cliente (en Render, 4: Vercel, Cloudflare y Render agregan las suyas; vacía = 0, solo fuera de producción). Respaldo cuando falta `CLIENT_IP_HEADER`. Obligatoria en producción. El rate limiting usa la IP que está a esa distancia desde la derecha; lo que está más a la izquierda lo manda el cliente |
| `APP_ORIGIN` | Render | Dominio de la app, para CORS de `/health` |
| `RATES_BASE_URL` | Render | `https://dolarapi.com` |
| `PRICES_DATA912_URL` | Render, local | `https://data912.com` |
| `PRICES_ARGENTINADATOS_URL` | Render, local | `https://api.argentinadatos.com` |
| `PRICES_COINGECKO_URL` | Render, local | `https://api.coingecko.com/api/v3` |
| `COINGECKO_API_KEY` | Render | Opcional: clave del plan gratuito (Demo) para tener más pedidos por minuto |
| `ADMIN_EMAILS` | Render | Emails separados por coma que reciben el rol de administrador al ingresar |
| `PUBLIC_APP_URL` | Render, local | URL pública de la app (`https://<app>.vercel.app`; `http://localhost:4200` en local). Con ella se arman la dirección de retorno de OAuth y las redirecciones después del ingreso |
| `OAUTH_COOKIE_SECRET` | Render, local | Firma de la cookie `oauth_tx` (32 caracteres o más) |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Render, local | Credenciales OAuth de Google. Sin ellas, el ingreso con Google está apagado y el botón no aparece. Si están, `PUBLIC_APP_URL` y `OAUTH_COOKIE_SECRET` son obligatorias |
| `API_DIRECT_URL` | Vercel (build) | URL de Render para el pedido de `/health` |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME` | Render, local | Token y usuario del bot (de @BotFather). Sin ellos, el bot está apagado y Perfil › Telegram no aparece |
| `TELEGRAM_WEBHOOK_SECRET` | Render, local | El `secret_token` del webhook (A-Z, a-z, 0-9, `_` y `-`; 32 caracteres o más). Obligatoria si está el token |
| `TELEGRAM_CODE_PEPPER` | Render, local | Pepper del hash de los códigos de vinculación |
| `MERCADOPAGO_CLIENT_ID`, `MERCADOPAGO_CLIENT_SECRET` | Render, local | Credenciales de la aplicación de Mercado Pago Developers. Sin ellas, la conexión está apagada y Perfil › Mercado Pago no aparece. Si están, `PUBLIC_APP_URL`, `MERCADOPAGO_WEBHOOK_SECRET` y `FEED_TOKEN_KEY` son obligatorias |
| `MERCADOPAGO_WEBHOOK_SECRET` | Render, local | Clave secreta de los webhooks de la aplicación, para validar `x-signature` |
| `FEED_TOKEN_KEY` | Render, local | 32 bytes en base64 para cifrar las credenciales de las conexiones. Cambiarla obliga a volver a conectar |
| `AGENT_LLM_API_KEY` | Render, local | Clave del proveedor de IA (OpenAI). Sin ella o sin los modelos, el agente está apagado (iteración 17) |
| `AGENT_LLM_BASE_URL` | Render, local | Opcional: URL de otra API compatible con la de OpenAI |
| `AGENT_CHAT_MODEL`, `AGENT_FILES_MODEL` | Render, local | Modelo de la conversación y modelo para leer resúmenes y armar mapeos |
| `AGENT_CHAT_REASONING_EFFORT` | Render, local | Opcional: el razonamiento del modelo de conversación (`none`, `low`…). GPT-6 Terra y Luna necesitan `none` para usar herramientas en Chat Completions |
| `AGENT_FILE_KEY` | Render, local | 32 bytes en base64 para cifrar los archivos subidos al agente. Obligatoria con `AGENT_LLM_API_KEY` |

En local: `docker compose` con Postgres, `.env` a partir de `.env.example`, y `nx serve api` + `nx serve web` con proxy de `/api` al puerto de la API.

## Administración y planes

El administrador y los planes viven en la misma API y la misma app, separados por rol. Los límites de cada plan se verifican en un solo lugar del backend antes de crear cualquier recurso, y el modelo ya deja lugar para sumar cobro real después.

### Esquema (agregados)

```prisma
enum Role          { USER ADMIN }
enum UserStatus    { ACTIVE SUSPENDED }
enum PlanSource    { DEFAULT ADMIN REQUEST PAYMENT }   // PAYMENT: reservado para el cobro
enum RequestStatus { PENDING APPROVED REJECTED }

// En User:
//   role       Role       @default(USER)
//   status     UserStatus @default(ACTIVE)
//   lastSeenAt DateTime?

model Plan {
  id          String    @id @default(uuid()) @db.Uuid
  key         String    @unique          // "free", "pro"
  name        String
  description String
  priceArs    Decimal?  @db.Decimal(18, 2) // solo de referencia, no se cobra
  limits      Json      // validado con Zod: { maxAccounts, maxPockets, maxCards, maxGoals, maxFixed: int | null; investments: boolean }
  isDefault   Boolean   @default(false)   // exactamente uno (índice único parcial en SQL)
  isPublic    Boolean   @default(true)    // aparece en la página de planes
  sortOrder   Int       @default(0)
  archivedAt  DateTime?
  createdAt   DateTime  @default(now())
}

// Historial de planes de cada usuario; el vigente es el último sin vencer.
model UserPlan {
  id        String     @id @default(uuid()) @db.Uuid
  userId    String     @db.Uuid
  planId    String     @db.Uuid
  source    PlanSource
  startsAt  DateTime   @default(now())
  endsAt    DateTime?
  grantedBy String?    @db.Uuid   // admin que lo asignó
  @@index([userId, startsAt])
}

model PlanRequest {
  id        String        @id @default(uuid()) @db.Uuid
  userId    String        @db.Uuid
  planId    String        @db.Uuid
  message   String?
  status    RequestStatus @default(PENDING)
  decidedBy String?       @db.Uuid
  decidedAt DateTime?
  createdAt DateTime      @default(now())
  @@index([status, createdAt])
}

// Configuración global: plan por defecto, registro abierto, aviso, categorías sugeridas, cotización por defecto.
model AppSetting {
  key       String   @id
  value     Json     // cada clave con su esquema Zod en libs/contracts
  updatedAt DateTime @updatedAt
  updatedBy String?  @db.Uuid
}

model AuditLog {
  id           String   @id @default(uuid()) @db.Uuid
  actorId      String   @db.Uuid
  action       String   // "user.suspend", "plan.update", "setting.update"...
  targetUserId String?  @db.Uuid
  payload      Json     // antes y después del cambio; nunca datos financieros
  createdAt    DateTime @default(now())
  @@index([createdAt])
  @@index([targetUserId])
}

// Un registro por usuario y día con actividad: alimenta "activos en 7 y 30 días".
model ActivityDay {
  userId String   @db.Uuid
  date   DateTime @db.Date
  @@id([userId, date])
}
```

### Límites de plan

- `libs/domain`: `checkLimit(limits, resource, used)` y `resolveCurrentPlan(userPlans, defaultPlan, now)`, puras y con tests.
- `apps/api`: `EntitlementsService` con `assertCanCreate(userId, resource)`, llamado por cada servicio antes de crear una cuenta, un apartado, una tarjeta, una meta o un fijo, y un decorador `@RequiresFeature('investments')` para los endpoints de una funcionalidad. Si no se puede, responde 403 con `code: PLAN_LIMIT_REACHED` o `FEATURE_NOT_IN_PLAN` y `{ resource, limit, used }`.
- `GET /me/plan`: plan vigente, límites, uso actual y vencimiento. El front lo guarda en un store y lo usa para mostrar el uso, ocultar funcionalidades y abrir la hoja "Pedir otro plan" cuando la API responde con esos códigos.
- `GET /plans` es público (sin login) para la página de planes; `POST /plan-requests` pide un cambio.
- La migración crea los planes iniciales ("Gratis" por defecto y "Pro") con límites a definir desde el panel.

### API de administración

- Controladores bajo `/api/v1/admin/*` con `RolesGuard('ADMIN')`, que consulta el rol en la base en cada pedido (no confía solo en el token).
- El JWT suma el claim `role` para que el front muestre u oculte el panel; el cambio de rol se refleja al próximo refresh.
- El rol se otorga con la variable `ADMIN_EMAILS` (lista separada por comas): al ingresar, un email de la lista pasa a `ADMIN`. No hay forma de pedirlo desde la app.
- El módulo `admin` solo importa `users`, `plans`, `settings`, `audit` y `metrics`; nunca los módulos financieros. Un test e2e verifica que ninguna respuesta de `/admin` contenga montos ni nombres de cuentas.
- Toda escritura de admin se hace dentro de una transacción que también inserta su `AuditLog`.
- Un middleware registra `ActivityDay` y `lastSeenAt` como máximo una vez por usuario y día.
- Suspender revoca todas las familias de refresh tokens y hace que el login responda `ACCOUNT_SUSPENDED`. El guard de JWT consulta el estado del usuario en cada pedido: el access token de un suspendido o de un usuario borrado responde 401 enseguida, sin esperar los 15 minutos de vida del token.

| Método y ruta | Caso de uso |
| --- | --- |
| `GET /admin/metrics` | ADM-02 |
| `GET /admin/users?query=&plan=&status=&cursor=`, `GET /admin/users/:id` | ADM-03 |
| `POST /admin/users/:id/plan`, `/suspend`, `/reactivate`, `/logout`; `DELETE /admin/users/:id` | ADM-04, PLN-06 |
| `GET/POST /admin/plans`, `PATCH /admin/plans/:id` | PLN-01, 02 |
| `GET/PUT /admin/settings/:key` | ADM-05 |
| `GET /admin/plan-requests`, `POST /admin/plan-requests/:id/approve` y `/reject` | ADM-06 |
| `GET /admin/audit?cursor=` | ADM-07 |

### Web

- Rutas `/admin/**` en la misma app Angular, con carga diferida y un guard por rol. Layout propio de escritorio (barra lateral: Resumen, Usuarios, Planes, Solicitudes, Configuración, Auditoría); reutiliza `libs/web-ui`.
- Perfil del usuario: sección "Tu plan" con el uso de cada límite (`pl-progress`) y el botón para pedir otro plan.
- `/planes`: página pública prerenderizada con la misma identidad que la landing, que lee `GET /plans` al cargar.
- El aviso global (si hay uno vigente) se muestra arriba de la app, descartable por sesión.

### Cobro, más adelante

Cuando se cobre: una interfaz `PaymentProvider` con una implementación para suscripciones de Mercado Pago, un webhook que crea `UserPlan` con `source: PAYMENT` y `endsAt` al fin del período pago, y la página de planes con botón de suscripción. Nada de lo anterior cambia: los límites siguen saliendo del plan vigente.

## Docker y VPS

La API se empaqueta como imagen Docker desde el primer día: la misma imagen corre en Render y en un VPS, y Docker Compose se usa también para desarrollo local. Mudarse a un VPS no requiere tocar código, solo levantar el compose y apuntar el dominio.

### Imágenes y archivos

| Archivo | Qué hace |
| --- | --- |
| `apps/api/Dockerfile` | Multi-stage: instala dependencias con pnpm, corre `nx build api` y genera el cliente de Prisma; la imagen final (Node slim, usuario sin privilegios) lleva solo `dist`, dependencias de producción y las migraciones |
| `apps/api/docker-entrypoint.sh` | Corre `prisma migrate deploy` y después arranca el servidor |
| `apps/web/Dockerfile` | Solo para el VPS: build de Angular y una imagen de Caddy con los archivos estáticos |
| `docker-compose.yml` | Desarrollo local: Postgres (y opcionalmente la API) |
| `deploy/docker-compose.prod.yml` | VPS: Caddy, API, Postgres y el job de backup |
| `deploy/Caddyfile` | Proxy y archivos estáticos con HTTPS automático |

```
platin.example.com {
  encode zstd gzip
  handle /api/* {
    reverse_proxy api:3000
  }
  handle {
    root * /srv/web
    try_files {path} {path}/index.html /index.html
    file_server
  }
}
```

Caddy cumple en el VPS el mismo papel que Vercel en el plan gratuito: un solo dominio, `/api` reenviado a la API y el resto servido como estático. Por eso el front y la cookie de auth no cambian.

### Qué cambia según dónde corra

| Tema | Render + Vercel + Neon | VPS |
| --- | --- | --- |
| Punto de entrada | Rewrite de Vercel | Caddy |
| HTTPS | Automático del proveedor | Automático de Caddy (Let's Encrypt) |
| Base de datos | Neon | Contenedor de Postgres con volumen persistente |
| Cabecera secreta | Sí | No hace falta: la API no se expone, solo Caddy |
| Servidor dormido | Sí, se despierta con `/health` | No |
| Backups | Los de Neon | `pg_dump` diario a almacenamiento externo compatible con S3, con retención de 7 diarios y 4 semanales |
| Deploy | Automático al hacer push | GitHub Actions construye las imágenes, las sube a GitHub Container Registry y entra por SSH para `docker compose pull && docker compose up -d` |
| Mantenimiento | Del proveedor | Propio: actualizaciones, firewall con solo 22, 80 y 443 abiertos, SSH solo con clave, fail2ban |

### Reglas para que siga siendo portable

- Toda la configuración por variables de entorno; nada del proveedor dentro del código.
- La API escucha en `PORT` y escribe logs en JSON a la salida estándar.
- `ORIGIN_SECRET` es obligatoria en producción. Un VPS sin Vercel adelante la desactiva de forma explícita con `ALLOW_DIRECT_ACCESS=true`, y ajusta `TRUST_PROXY_HOPS` a su propio proxy (por ejemplo, 1 con Caddy).
- En producción la API no arranca con los secretos de ejemplo (`change-me…`), con un solo carácter repetido ni con `JWT_ACCESS_SECRET` igual a `REFRESH_TOKEN_PEPPER`.
- `/health` sirve para todos: Docker `HEALTHCHECK`, Render y el wake-up del front.
- Las migraciones corren al arrancar el contenedor, igual en todos los entornos.

## Testing y convenciones

Las reglas de negocio se testean como funciones puras; la API, con tests e2e contra Postgres real; el front, solo en lo que tiene lógica.

### Qué se testea

| Capa | Herramienta | Qué cubre | Objetivo |
| --- | --- | --- | --- |
| `libs/domain` | Vitest | Cada regla de la especificación, con casos borde (meses cortos, cierre en feriado, redondeo de cuotas, metas vencidas) | 100 % de las funciones públicas |
| `libs/contracts` | Vitest | Esquemas: montos como string, fechas y períodos válidos | Casos de error principales |
| `apps/api` | Vitest + Supertest, Postgres en Docker | Cada endpoint: camino feliz, validación, aislamiento entre usuarios, transacciones | Un archivo e2e por módulo |
| `apps/web` | Vitest + Angular Testing Library | Stores, carga rápida, interceptor de auth | Lo que tiene lógica; no snapshots |
| Punta a punta | Playwright (segunda tanda) | Registro → cargar gasto → ver inicio | Un recorrido por flujo crítico |

Los casos de la especificación son tests literales. Por ejemplo: meta de USD 15.000 a diciembre 2027 con USD 4.200 en octubre 2026 devuelve USD 771,43 por mes.

### Convenciones de código

- TypeScript `strict`; prohibido `any` salvo justificado en un comentario.
- Código, nombres y commits en inglés; textos de la interfaz en español en un archivo por feature (preparado para i18n aunque no se use).
- Commits con Conventional Commits (`feat(cards): split installments`).
- ESLint + Prettier; `nx affected -t lint` en el CI.
- Nunca `number` para montos: `Money` en el dominio, `Decimal` de Prisma en la API, string en el JSON.
- Fechas: `YYYY-MM-DD` sin zona horaria para fechas de negocio; `DateTime` UTC solo para auditoría (`createdAt`). El "hoy" del usuario se calcula en `America/Argentina/Buenos_Aires`.
- Nada de lógica de negocio en controladores ni componentes: va a `libs/domain` o al servicio.
- Cada decisión que cambie este documento se registra como ADR corto en `docs/adr/`.

## Preguntas abiertas

Nueve puntos a resolver; los tres primeros se verifican en la fase 0 del plan, antes de escribir funcionalidades.

- [ ] **Prisma 7 + Nest en ESM**: Prisma 7 exige ESM y un adaptador de driver. Verificar que el build de Nest dentro de Nx funcione así; si trae fricción, usar Prisma 6 (CommonJS) y migrar después.
- [ ] **Reenvío de Vercel con el servidor dormido**: la documentación no indica un tiempo máximo para reenvíos externos. Probar un pedido a `/api` con Render dormido; el pedido directo a `/health` ya evita depender de esto.
- [ ] **Licencia de Uncut Sans**: confirmar que permite autoalojarla en la app.
- [ ] **Precio para valuar dólares**: venta (propuesta actual), compra o promedio.
- [ ] **Histórico de cotizaciones**: evaluar ArgentinaDatos para cargar movimientos con fechas viejas.
- [ ] **Mercado Pago** (fase 40): qué movimientos de una cuenta personal informa la API y cuáles avisa al momento; si las fechas vienen con zona horaria; bruto o neto; reintentos del webhook; PKCE.
- [ ] **Patrimonio con inversiones en vivo** (iteración 15): el inicio usa el saldo de los apartados, que se mueve con la valuación mensual; evaluar si conviene usar el valor en vivo de Inversiones.
- [ ] **Condiciones de uso de Data912** antes de abrir el precio automático a usuarios pagos; alternativas: API de IOL o BYMA Market Data.
- [ ] **Dominio**: usar el subdominio gratuito de Vercel (`platin.vercel.app` si está libre) o comprar uno propio.

## Fuentes

- [Prisma: guía de migración a v7](https://www.prisma.io/docs/v6/orm/more/upgrades/to-v7)
- [Vercel: rewrites a orígenes externos](https://vercel.com/docs/rewrites)
- [Render: plan gratuito](https://render.com/docs/free)
- [Neon: precios y límites](https://neon.com/pricing)
- [DolarApi: Dólar Bolsa (MEP)](https://dolarapi.com/docs/argentina/operations/get-dolar-bolsa)
- [Mercado Pago: OAuth, crear y renovar el token](https://www.mercadopago.com.ar/developers/es/reference/authentication/oauth/_oauth_token/post)
- [Mercado Pago: webhooks y validación de `x-signature`](https://www.mercadopago.com.ar/developers/es/docs/checkout-pro/additional-content/notifications/webhooks)
- [Mercado Pago: reporte de liberaciones por API](https://www.mercadopago.com.ar/developers/es/docs/checkout-pro/additional-content/reports/released-money/introduction)
- [Angular: versión 22](https://www.gitclear.com/open_repos/angular/angular/release/v22.0.6)
