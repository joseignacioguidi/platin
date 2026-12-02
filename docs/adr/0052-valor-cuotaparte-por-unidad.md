# 0052 — El valor cuotaparte de ArgentinaDatos es el de 1.000 cuotapartes

Fecha: 2026-12-02 · Issue #27 (proyecto Tareas).

## Contexto

Los FCI vinculados mostraban su valor multiplicado por 1.000. Por ejemplo, Superfondo Renta Fija - Clase A figuraba a "$ 184.310,88", cuando su cuotaparte vale $ 184,310881. Eso inflaba saldos, rendimientos y patrimonio: Supergestión MIX VI llegó a $ 52.764.219,65, con un Rendimiento de + $ 52.360.818,65.

La causa no es un separador decimal mal leído. ArgentinaDatos replica lo que informa la CAFCI, y su `vcp` es el valor de **mil** cuotapartes. En la fila del 01/12/2026 de esa clase, `patrimonio ÷ ccp` = 425.768.985.890,62 ÷ 2.310.058.872,24 = 184,31, mientras que `vcp` = 184310,881. Lo mismo pasa en todas las clases que revisamos (1810 Ahorros Activos, 1822 Raíces Ahorro Plus…). La ADR 0041 tomó `vcp` como el valor de una cuotaparte, y el ejemplo de la especificación también: 150 cuotapartes a $ 20.615,519.

Las **cantidades** de cuotapartes que cargó cada usuario están bien: son las de su banco.

## Decisiones

- **Precio = `vcp` ÷ 1.000** (`unitValue` en el proveedor), en las tres lecturas: catálogo, último precio e histórico. Entra a la columna `Decimal(18, 6)` sin perder nada, porque `vcp` trae hasta 3 decimales.
- **Migración `20261205120000_fund_unit_price`:** divide por 1.000 los precios ya guardados de ArgentinaDatos. Es solo de datos y no cambia el esquema.
- **Tarea `fix-fund-scale`** (`pnpm nx run api:fix-fund-scale --args="--dry-run"`, o `node scripts/fix-fund-scale.mjs` con el `DATABASE_URL` de producción). Corrige lo que se escribió con los precios viejos:
  - **Qué toca.** Las inversiones vinculadas a un FCI y las que fueron FCI vinculados y se pasaron a mano. Estas conservan su tipo FCI y sus valuaciones automáticas.
  - **Valuaciones automáticas.** Toda valuación automática creada antes de que terminara la migración usó el precio ×1.000, así que se divide por 1.000. El corte es el `finished_at` de la migración en `_prisma_migrations`.
  - **Saldo inicial.** Un FCI vinculado sin cargar lo que se pagó arrancó con su valor inflado como saldo inicial. Se divide si es unas 1.000 veces la cantidad × el precio actual.
  - **Rendimientos.** En orden de fecha, cada valuación posterior a un cambio conserva su valor y recalcula su Rendimiento (valor − saldo anterior), así que el saldo después de cada valuación sigue siendo su valor. Una valuación cargada a mano nunca cambia de valor.
  - **Cotización.** El Rendimiento conserva la que tenía congelada. Si una valuación no tenía movimiento y ahora lo necesita, se usa la cotización de su fecha.
  - **Se puede repetir.** Al corregir una valuación se actualiza su `createdAt`, así que una segunda corrida no encuentra nada.
  - La regla pura es `fundScaleCorrections` en `libs/domain`.
- **Control de escala (`isPriceScaleJump`).** No se guarda un precio que sea 500 veces o más el último guardado (o 500 veces menor) si este tiene menos de 31 días. El instrumento conserva su último precio y queda una advertencia en el log. Ningún mercado se mueve tanto entre dos precios cercanos. Si pasa un mes sin precios, se acepta el nuevo, para no trabar un instrumento para siempre.
- **El precio se muestra con sus decimales**, de 2 a 6 (`formatPrice`, `pl-money` con `[price]="true"`): "$ 184,310881", "$ 21.420,00". Así se puede comparar con el banco. Los montos siguen con 2 decimales.
- **El ejemplo de la especificación** pasa a $ 20,615519 por cuotaparte: 150 cuotapartes valen $ 3.092,33, e invertir $ 500.000 propone 24.253,57324257 cuotapartes. Es el mismo fondo y la misma fecha, ahora en la escala correcta.

## Consecuencias

- Después del deploy hay que correr `fix-fund-scale` contra producción, primero con `--dry-run`. La migración se aplica sola al desplegar, pero la tarea no.
- Una inversión que se vinculó con un saldo distinto de su valor real puede tener un Rendimiento negativo grande después de la corrección. Por ejemplo, si Supergestión MIX VI tenía $ 403.401 de saldo y vale $ 52.764,22, queda − $ 350.636,78. Eso refleja una diferencia entre lo cargado y el banco (cantidad o saldo), no el bug. Conviene revisar esas inversiones a mano.
- Una inversión que fue FCI vinculado, se pasó a mano **y además** se cambió de tipo no se encuentra, porque nada la distingue de una inversión a mano.
