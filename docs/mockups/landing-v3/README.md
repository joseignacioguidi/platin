# Landing v3 (iteración 18): referencia de diseño

Mockups de la landing v3 (fase 51, LAN-04), exportados del canvas de diseño "platin · Landing v3". Son una **referencia**, no código de producción: el markup es estático y tiene los estilos en línea. Hay que replicar los valores (textos, colores, tamaños, bordes y orden de las secciones) en `apps/web/src/app/landing/` con los tokens de Tailwind, sin copiar el markup.

## Contenido

- `Escritorio.dc.html`: la landing a 1440 px.
- `Celular.dc.html`: la landing a 390 px.
- `support.js` y `vendor/react*.js`: el runtime que dibuja los mockups (el mismo de `landing-v2/`). No es parte del diseño.

Las pestañas del agente y de las integraciones funcionan en los mockups: al tocarlas cambia el contenido.

## Qué cambia respecto de la landing v2

- **Hero (opción B, la elegida):** se arma alrededor del agente. La cara va más chica arriba, después el titular, una bajada que nombra al agente y una caja de chat con un ejemplo ("¿Me alcanza para pagar todo este mes?"). Debajo van el campo "Preguntale a platin…" y tres preguntas sugeridas. Las pastillas flotan a los costados; en celular van debajo del chat. Se sumaron "Cartera" y "Mercado Pago · Café". El globo que rotaba mensajes se va.
- **Preguntas:** sin cambios, salvo el por día, que pasa a decir "hasta fin de mes".
- **Inversiones (nueva):** una cartera de ejemplo con su dona y cuatro tipos (FCI, CEDEAR, bono y plazo fijo), con la marca "Incluido en Pro".
- **Agente (nueva):** "Preguntale a platin." con las pestañas Cargar e Importar resumen. Las consultas no tienen pestaña porque ya están en el hero.
- **Integraciones:** reemplaza a la sección del chat. Tiene una pestaña "Telegram · WhatsApp", con lo de la v2, y otra "Mercado Pago" (nueva). La marca "Nuevo" pasa a Mercado Pago.
- **Planes:** Gratis y Pro al final de la landing, en `#planes`. La página `/planes` redirige ahí.
- **Cierre:** "Cargá tus cuentas con el saldo de hoy o conectá Mercado Pago, y platin te dice tu libre del mes. Es gratis."
- **Barra de arriba:** enlaces a Cómo funciona, Inversiones, Agente, Integraciones y Planes.

## Notas

- **Ejemplos:** los montos y los mensajes son ejemplos coherentes con los de la landing (libre $ 412.300, cartera $ 6.240.000). La tabla del resumen sigue el ejemplo de la Visa de `docs/agente.md`. Las fechas del mockup ("Precio al 27/11", "vence el 15/12", "cierra el 26/11", las de cada línea) se vencen: en la landing son relativas (ADR 0051).
- **Tipografía:** los mockups usan Hanken Grotesk porque Uncut Sans no estaba disponible en el editor. La landing usa Uncut Sans y JetBrains Mono, como siempre.
- **Campo del hero:** en el mockup es un `<input>`. En la landing va un enlace al registro con el aspecto de un campo, para que nadie escriba algo que no va a ningún lado (ver la arquitectura de la iteración 18).
- **Planes:** los límites y los precios de las tarjetas son de muestra. En la landing salen de `GET /plans`. Están por confirmar el límite de Mercado Pago en Pro y la cantidad de importaciones del agente.
- **Logos:** no se usan los de Telegram, WhatsApp ni Mercado Pago.
- **Bloque del agente:** oscuro, igual que el cierre (ADR 0051).
- **Movimiento:** la aparición de los mensajes no se ve en el mockup, que es estático. Está descrita en LAN-04 y en "Identidad visual y UX › Landing".

## Ver

Serví la carpeta (por ejemplo, con `python3 -m http.server`) y abrí cada `.dc.html`.
