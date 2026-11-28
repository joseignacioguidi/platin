# 0044 — Cartera: decisiones de implementación

Fecha: 2026-11-28 · Iteración 16, fase 46 (INV-17). Completa el ADR 0042 con lo que se decidió al construir la cartera.

## Decisiones

- **Más datos en `GET /investments`, para no convertir monedas en el navegador.**
  - Cada posición suma `baseValue` (su valor en moneda base con la cotización de hoy) además de `weight`.
  - `byAccount` suma `invested`, `yield` y `yieldRate` en moneda base.
  - `base.unvalued` lista las monedas sin cotización (la pantalla avisa que no suman).
  - Con esto, la fila "Cartera" del detalle de la cuenta y las tarjetas de Inversiones salen de la misma respuesta que ya se pide, sin un pedido por cuenta.
- **`GET /pockets/:id/investment` también trae `weight`** (vale `1.0000`: es una cartera de una sola posición).
- **La evolución cuenta las inversiones que ya existían a cada fin de mes.** Una reserva creada después de esa fecha no suma, aunque su saldo inicial represente algo que se tenía antes. Lo que se carga hoy aparece desde hoy.
- **Doce fines de mes más hoy** (13 puntos) con `months=12`. `months` acepta de 1 a 24.
- **Cotización histórica sin estimaciones.** Para cada fin de mes se usa la cotización guardada de ese día o la anterior más cercana (`RatesService.historicalTable`). Si no hay ninguna hasta esa fecha, esa moneda no suma (a diferencia de `tableFor`, que usa la más vieja conocida como estimación). Tampoco se le pide nada a la fuente.
- **La cartera de todas las cuentas** vive en `/app/ahorros/inversiones/cartera`, fuera de las pestañas de la sección, con "Volver a Inversiones". La de una cuenta, en `/app/cuentas/:id/cartera`, marca "Cuentas" en la navegación.
- **Título de la página.** La ruta tiene "Cartera · platin"; la de una cuenta lo cambia a "Cartera Santander · platin" cuando conoce el nombre.
- **La fila "Cartera" necesita la vista de inversiones.** Si el plan no incluye inversiones (el pedido responde error), el detalle de la cuenta sigue mostrando las reservas de inversión una por una. Una cuenta archivada también las muestra una por una.
- **Composición por cuenta en la tarjeta** con `pl-stacked-bar` (como el resumen de arriba) y **por tipo en la pantalla de cartera** con `pl-donut`.
- **`pl-line-chart`**: cada punto es un objetivo de 44 px enfocable con `plChartPoint`, que lee el valor y lo invertido ("Octubre 2026: Valor $ 2.050.000 · Invertido $ 1.950.000") y respeta "ocultar montos". Con más de 7 puntos se rotula un mes sí y uno no, siempre el último ("hoy").
- **Reparto por moneda**: el monto en su moneda va debajo del nombre (en 360 px no entraba en la misma línea).

## Consecuencias

- Sin cambios en el esquema ni dependencias nuevas.
- Los porcentajes se muestran con un decimal y pueden no sumar exactamente 100.
