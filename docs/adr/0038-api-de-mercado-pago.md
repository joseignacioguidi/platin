# 0038 — API de Mercado Pago: qué informa de una cuenta personal

Fecha: 2026-11-29 · Iteración 14, fase 40 (parcial). Complementa la 0037 y la 0039. Issue #20.

## Contexto

La fase 41 se implementó sin la prueba técnica de la fase 40 (ADR 0039), con lo que decía la documentación pública. En producción apareció el primer desvío: sacar plata de una reserva entraba como **ingreso** en el saldo de la cuenta y la reserva de platin no bajaba (issue #20). `MercadoPagoProvider` nunca generaba `RESERVE_IN` ni `RESERVE_OUT`.

Para ver qué informa de verdad la API se corrió `api:mp-probe fetch` contra la cuenta personal, con un depósito y un rescate hechos a propósito. El OAuth en local no se pudo usar: Mercado Pago solo acepta direcciones de retorno `https://`. En su lugar se usó el access token de producción de la propia aplicación (`MP_PROBE_ACCESS_TOKEN`, que el script lee del `.env` y no escribe en disco). Como la aplicación es de la misma cuenta, ese token lee los pagos propios.

La salida anonimizada está en `docs/adr/anexos/0038-mercado-pago.md`.

## Lo que se encontró

**Endpoints**

| Endpoint | Respuesta | Sirve |
| --- | --- | --- |
| `GET /v1/payments/search` como cobrador y como pagador | 200 | Sí: trae pagos, cobros, transferencias y movimientos de reservas |
| `GET /v1/payments/:id` | 200 | Sí |
| `GET /users/:id/mercadopago_account/balance` | 403 | No |
| `GET /mercadopago_account/movements/search` | 403 | No |
| `GET /v1/asset_management/investments` | 404 | No |
| Reportes de liberaciones y de dinero en cuenta | 200 (lista) | No se exploraron más |

**Tipos de movimiento (`operation_type`) en 30 días**

| Movimiento | `operation_type` | Cómo se reconoce |
| --- | --- | --- |
| Pago con QR o en línea | `regular_payment` | `point_of_interaction.business_info.branch`: `QR`, `Virtual` |
| Transferencia enviada o recibida | `money_transfer` | `branch: Intra MP` |
| Ingreso de dinero a la cuenta (CVU, dólar MEP) | `account_fund` | `branch: null` o `Dolar MEP - Transfer IN` |
| Débito automático | `recurring_payment` | — |
| **Poner plata en una reserva** | `partition_transfer` | `amounts.collector.transaction_destination.fund_partition = available_for_pots`; `branch: AM-to-POT - Partition Transfer` |
| **Sacar plata de una reserva** | `partition_transfer` | `amounts.payer.transaction_source.partitions[].partition = available_for_pots`; `branch: POT-to-AM-Partition Transfer` |

**Reservas**

- Un movimiento de reserva es un pago de la persona a sí misma: `collector_id` y `payer.id` son el mismo usuario. Por eso el proveedor lo leía como un cobro (ingreso).
- La reserva se identifica por `subpartition.id` (un uuid) y su nombre viene en `subpartition.name`. En un depósito está en el destino (`collector.transaction_destination`); en un rescate, en el origen (`payer.transaction_source.partitions[]`). El mismo uuid aparece en `external_reference` (`POTS3_<uuid>_…`).
- `available` es el saldo de la cuenta y `available_for_pots`, las reservas.
- `description` viene en `null` y `metadata` vacío.
- El monto (`transaction_amount`) es el mismo de los dos lados: no hay comisión.

**Otros datos**

- Las fechas vienen con `-04:00`, no `-03:00`. `localDateAt` las pasa bien a la fecha de Argentina.
- **Desde la búsqueda como pagador, `collector_id` y `payer.id` vienen en `null`**, también al pedir el pago por su id: pagos con QR, transferencias enviadas. La búsqueda como cobrador sí los trae. No se verificó si con un token de OAuth (el de producción, de otra cuenta conectada) pasa lo mismo. Ver "Pendiente".

## Decisiones

- **`partition_transfer` se reconoce antes que cobrador y pagador.** El tipo sale de las particiones (`available_for_pots` en el destino es `RESERVE_IN`, en el origen es `RESERVE_OUT`), no del texto de `branch`, que parece pensado para personas. Así funciona aunque la búsqueda no traiga `collector_id` ni `payer.id`.
- **`externalReserveId` es `subpartition.id` y `reserveName`, `subpartition.name`.** Con eso funciona lo que ya existía: la primera vez queda en "Para revisar" (`RESERVE_NOT_MAPPED`) con el nombre de la reserva de Mercado Pago para asignarla (MPG-09), y después entra solo como transferencia (MPG-05).
- **El motivo de la transferencia es el nombre de la reserva**, o "Reserva" si no viene.
- **Un `partition_transfer` sin reserva en ningún lado no crea nada**, en lugar de inventar un ingreso o un gasto.
- **Para corregir lo que ya entró mal, MPG-08 suma "Es de una reserva"** (`POST /transactions/:id/convert` con `{ to: 'RESERVE', toPocketId }`). Un ingreso pasa a ser una transferencia desde la reserva y un gasto, una transferencia hacia ella. La reserva tiene que ser de la misma cuenta y de la misma moneda; si no, 404.

## Consecuencias

- Los rescates ya no inflan el total. Los depósitos tienen la misma forma (la persona es cobradora y pagadora), así que con el código anterior también podían entrar como ingreso; en la cuenta probada no pasó, y no se sabe por qué. Ahora los dos son transferencias.
- Los rescates que ya entraron como ingreso se corrigen a mano desde el detalle del movimiento, con "Es de una reserva".
- La conversión no asigna la reserva de Mercado Pago a la de platin: esos movimientos viejos no traen el id de la reserva. La asignación se hace la primera vez que llegue un movimiento nuevo de esa reserva.

## Pendiente

- **Pagos como pagador sin ids.** Si en producción también vienen sin `collector_id` ni `payer.id`, `normalizePayment` los descarta y los pagos con QR y las transferencias enviadas no entran. Hay que confirmarlo con un pago real y la cuenta conectada; si se confirma, el lado se tiene que deducir de otra forma (por ejemplo, de qué búsqueda lo trajo, o de `amounts.payer` y `amounts.collector`).
- **Webhooks**: no se probó qué tópico llega para un `partition_transfer` ni las demoras y reintentos.
- **Compra de dólares**: aparece como `account_fund` con `branch: Dolar MEP - Transfer IN`. No se mapeó a `FX`.
- **Rendimientos**: no aparecieron en la búsqueda de pagos.
