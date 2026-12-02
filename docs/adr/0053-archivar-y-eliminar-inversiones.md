# 0053 — Archivar una inversión con saldo y eliminarla

Fecha: 2026-12-02 · Issue #26 (proyecto Tareas).

## Contexto

CTA-07 solo permitía archivar un apartado con saldo cero, y no había forma de eliminar uno. Con las inversiones esto molesta: una inversión que ya no se sigue (o que se cargó mal) queda en las listas con su valor. El issue pedía archivar con saldo y eliminar con movimientos y valuaciones, y dejaba abierto si una inversión archivada con saldo sigue sumando al patrimonio.

## Decisiones

- **Una inversión archivada con saldo no suma.** Queda fuera de los totales de la cuenta, del "Total por moneda", del patrimonio, de la cartera y de las metas, igual que cualquier cosa archivada (lo definió José). Se puede desarchivar y vuelve a sumar.
- **Solo las inversiones se archivan con saldo.** El resto de los apartados sigue pidiendo saldo cero (`POCKET_NOT_EMPTY`). Para archivar una cuenta, solo cuentan los apartados activos: una inversión ya archivada con saldo no la traba.
- **`DELETE /api/v1/pockets/:id`, solo para inversiones** (`POCKET_NOT_DELETABLE` para el resto). Una sola transacción borra:
  - las valuaciones y los movimientos de la inversión;
  - sus transferencias **enteras**: la plata que entró desde la cuenta vuelve a su saldo, como si nunca se hubiera invertido (lo definió José);
  - en cascada, su vínculo con el instrumento, las correcciones de cantidad, el plazo fijo y los vínculos con metas.
  Una tarjeta que la tenía como medio de pago por defecto queda sin uno.
- **Cuándo no se puede eliminar:**
  - si un fijo la usa (`POCKET_HAS_FIXED`), porque un fijo con historia no se borra (`FIXED_HAS_HISTORY`);
  - si al borrar sus transferencias otra inversión vinculada quedaría con cantidad negativa (`HOLDING_UNITS_NEGATIVE`).
- **Una archivada también se puede eliminar.**
- **En la app:**
  - "Archivar" pide confirmación solo si la inversión tiene saldo ("Todavía vale $ X…").
  - "Eliminar inversión" siempre pide una segunda confirmación, que avisa que no se puede deshacer.
  - Después de eliminar, vuelve a la cuenta.

## Consecuencias

- Eliminar una inversión cambia el histórico de la cuenta de origen: desaparecen las transferencias, así que su saldo en esas fechas cambia. Es lo que se busca cuando la inversión se cargó mal; para dejar de seguirla sin tocar el pasado está archivar.
- Si un movimiento importado de Mercado Pago era una de esas transferencias, queda procesado sin transferencia (`transferId` en null) y no se vuelve a importar.
