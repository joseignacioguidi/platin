# 0047 — Agente: acciones con propuesta, decisiones de implementación

Fecha: 2026-11-28 · Iteración 17, fase 48 (AGT-04 a 06). Completa los ADR 0045 y 0046.

## Decisiones

- **Una herramienta de acción tiene dos pasos.** `prepare` corre cuando el modelo la llama: valida la entrada con el esquema del endpoint, revisa los datos (que la cuenta, la tarjeta o el resumen existan y sean de la persona) y arma cómo se ve el ítem. `execute` corre recién al confirmar, dentro de la transacción de la propuesta, y llama al mismo servicio que el controlador.
- **Todo o nada con `inTransaction`.** Los ítems marcados se ejecutan en orden. Si uno falla, la transacción se deshace y la respuesta es **200 con la propuesta abierta** y ese ítem con su `error` (el código, por ejemplo `CARD_ARCHIVED`). No es un 4xx: la propuesta sigue siendo válida y la persona puede desmarcar el ítem o corregirlo.
- **El agente reemplaza la propuesta abierta de la conversación** cuando arma otra ("no, con la visa"): la anterior queda `CANCELLED`. Las instrucciones le piden rearmarla completa.
- **Categoría.** En `crear_movimiento` mandan las reglas de comercio sobre la sugerencia del modelo. Sin regla ni sugerencia, el ítem queda desmarcado con "Elegí una categoría" y un selector en la tarjeta (`PATCH .../items/:itemId` con `categoryId`). Elegida la categoría, la tarjeta ofrece la regla con la primera palabra del motivo, como el bot (BOT-03).
- **Cuenta por defecto** de un gasto o ingreso sin cuenta: la última cuenta usada que tenga saldo en esa moneda (`TextEntryService.lastUsed`) o, si no, la primera.
- **[Editar] solo en movimientos nuevos** (gasto, ingreso o consumo en un pago o en cuotas desde la primera): abre la carga rápida con los datos del ítem. Si se guarda desde ahí, el ítem queda `EDITED` y sale de la propuesta. Las compras ya empezadas y las demás acciones no tienen [Editar]: se corrigen escribiendo. Llevar cada formulario de la app (fijos, metas, cuentas…) a aceptar datos de afuera no valía la pena para esta fase.
- **Qué se puede deshacer** (`proposalUndoable` en `libs/domain`): movimientos, consumos, transferencias, metas, fijos, reglas, valuaciones y correcciones de cantidad que la propuesta creó, durante 5 minutos, con las reglas de cada borrado (un consumo con el resumen cerrado no se borra y el deshacer falla entero). Editar, pagar, cerrar, ajustar un saldo o crear cuentas, reservas, tarjetas o categorías no se deshace: no tienen un borrado.
- **`channel: AGENT`** en movimientos y consumos (los únicos modelos con canal). Lo demás que crea el agente queda registrado en `AgentProposal.results`.
- **`charges.createIn` acepta cualquier `Channel`** (antes solo `APP` o `TELEGRAM`).

## Consecuencias

- Un ítem que se valida bien al proponer puede fallar al confirmar si los datos cambiaron (una tarjeta archivada en el medio): por eso cada servicio vuelve a validar.
- `fail()` guarda el error del ítem fuera de la transacción deshecha; si la base se cae justo en ese momento, la propuesta queda sin el error, pero sin nada creado.
