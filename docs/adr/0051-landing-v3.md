# 0051 — Landing v3: planes en la landing y decisiones de la fase 51

Fecha: 2026-12-01 · Iteración 18, fase 51 (LAN-04).

## Contexto

La fase 38 pedía que la landing no hiciera ningún pedido a la API. La landing v3 trae los planes a la landing (`#planes`) y la página `/planes` desaparece. Además, al implementar aparecieron detalles que la especificación y el mockup no fijaban.

## Decisiones

- **La landing pide `GET /plans` después de hidratar.** Es el único pedido. El prerender trae un esqueleto (dos tarjetas) y no los planes, así un cambio en Administración › Planes se ve sin volver a desplegar. Si la API no responde, se muestra "No pudimos cargar los planes." y un enlace "Ver los planes en la app" a `/app/perfil`.
- **`/planes` redirige a `/#planes` dos veces:** en Vercel con un 308, para los enlaces externos, y en el router, para la navegación dentro de la app. Los enlaces de la hoja de planes y de Mercado Pago apuntan directo a `/` con el fragmento `planes`.
- **Lo que muestra cada tarjeta** sale de los límites del plan (`planHighlights`):
  - Si los cinco recursos son ilimitados, van en una sola línea.
  - Siguen las inversiones, el agente con sus mensajes por día y las importaciones por mes (si son más de 0).
  - Después, la carga por mensaje y Mercado Pago: sin límite, con su límite por día o "Sin Mercado Pago" si es 0.
  - Al final, lo que falta ("Sin inversiones ni agente"), con un punto hueco en lugar de texto gris, que no llegaba a AA sobre el violeta.
  - La marca "Todo platin" del mockup no se usa: la API no la tiene.
- **Bloque del agente oscuro**, como en el mockup.
- **Fechas relativas** para que ningún ejemplo venza:
  - Inversiones: "Precio de hoy" y "vence en 14 días".
  - Resumen importado: "cierra este mes", el archivo `resumen-visa.pdf` y las líneas sin fecha.
  - La tabla suma la línea de Shell del ejemplo de `docs/agente.md`, para que cuadre con "Ya tenías cargados 3 consumos".
- **Pestañas:**
  - Sin JavaScript no hay tablist y los paneles se ven uno debajo del otro. La tablist aparece al hidratar.
  - Las flechas, Inicio y Fin cambian de pestaña (activación automática). Tab pasa al panel.
  - Al ocultar los paneles se mueve lo que está debajo. Por eso, cuando la tablist se acomoda, vuelve a mostrar la sección a la que apunta la URL. Esto también cubre la llegada a `/#planes` desde la app, cuando las secciones diferidas se dibujan después de que el router hizo scroll.
- **Aparición de mensajes** en `messageReveal`, compartida entre el chat de Telegram y las dos conversaciones del agente. Una conversación en una pestaña oculta espera a que la pestaña se muestre.
- **Campo del hero:** es un enlace a `/registro` con su texto visible como nombre accesible. Si se empieza a escribir sobre él, también lleva al registro.
- **Pastillas del hero:** flotan a los costados desde `xl` (1280 px) y, en pantallas más chicas, van debajo del chat. Entre 640 y 1280 px, a los costados se encimaban con la caja del chat.

## Consecuencias

- `plans-page.ts` y `wink-bubble.ts` se borraron. Los textos de la página de planes quedaron en `PLANS_TEXTS.page` para la sección.
- `/planes` ya no se prerenderiza.
