# 0046 — Agente: base y consultas, decisiones de implementación

Fecha: 2026-11-28 · Iteración 17, fase 47 (AGT-01 a 03, 07 a 09). Completa el ADR 0045.

## Decisiones

- **Herramientas de presentación.** Además de las de lectura, el modelo tiene tres herramientas que no consultan nada: `mostrar_tabla`, `llevar_a_pantalla` y `ofrecer_opciones`. Cada una agrega un bloque a la respuesta (tabla, botón a una pantalla, opciones para tocar), validado con `agentBlockSchema`. Así las listas largas salen como tabla (AGT-02) sin que la web interprete el texto.
  - `llevar_a_pantalla` solo acepta rutas `/app/...` (`agentPathSchema`): un enlace a otro sitio o a `/admin` se rechaza y el modelo recibe el error.
- **Montos en el texto** con la marca `{{money:45200.00:ARS}}`, que la web muestra con `pl-money` (respeta "ocultar montos"). El texto se muestra como texto: párrafos, ítems y negrita, nunca HTML.
- **Streaming.** Si el modelo escribe algo antes de usar una herramienta, la web lo descarta al llegar el evento `status`: el mensaje guardado es el texto de la última vuelta. Los pasos intermedios (pedidos de herramientas y sus resultados) se guardan para el contexto pero no se muestran.
- **Orden de los mensajes** por una columna `seq` autoincremental: varios mensajes de una vuelta se guardan en el mismo milisegundo y el orden de los pedidos y resultados de herramientas importa. Va en una segunda migración porque la primera ya agregaba `AGENT` al enum `Channel`, que en Postgres no se puede quitar para rehacerla.
- **Hasta 6 vueltas** por mensaje; en la última el modelo no recibe herramientas y tiene que responder. Se le mandan los últimos 40 mensajes y los resultados de más de 16.000 caracteres se recortan.
- **Errores de las herramientas** vuelven al modelo como `{ error: { code, detail } }`. Al segundo error seguido de la misma herramienta se le agrega la instrucción de explicarle a la persona qué falló.
- **El límite diario se cuenta después de responder**, y no cuenta si falla el proveedor (AGT-08). Dos mensajes simultáneos justo en el límite podrían pasar los dos; se acepta, porque el costo de uno de más es chico y bloquear la fila del usuario mientras responde el modelo no vale la pena.
- **Consentimiento con versión** (`AGENT_CONSENT_VERSION`). Si cambia el texto, `enabled` vuelve a `false` hasta aceptarlo de nuevo.
- **Limpieza sin cron** (como el ADR 0026): las conversaciones de más de 30 días se borran al usar el agente. "Empezar de cero" borra las conversaciones, pero no el uso del día: no sirve para reiniciar el límite.
- **Panel en escritorio, hoja en celular.** En escritorio el agente es un panel fijo a la derecha del shell, sin fondo que bloquee: se puede seguir navegando con el panel abierto (AGT-01). En celular es una hoja casi de pantalla completa, con un botón flotante sobre la barra de abajo. La conversación vive en `AgentStore`, así que no se pierde al cerrar o navegar.
- **El botón aparece solo si el servidor tiene el agente** (`GET /agent/status`). Con un plan sin `agent`, el botón muestra la marca del plan (PLN-07) y abre la hoja de planes.
- **Marca en Movimientos**: lo creado por el agente dice "· Agente", como "· Telegram".

## Consecuencias

- La guía de ayuda (`help-guide.ts`) hay que mantenerla cuando cambian las pantallas.
- Sin una clave real no se puede probar con el modelo: los tests usan `ScriptedLlmClient`.
