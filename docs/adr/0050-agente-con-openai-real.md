# 0050 — Agente: ajustes al probarlo con OpenAI

Fecha: 2026-11-28 · Iteración 17. Completa los ADR 0045 a 0049 con lo que apareció al correr el set de evaluación contra el proveedor real.

## Decisiones

- **Modelos**: `gpt-6.1-terra` para la conversación y `gpt-6.2-sol` para leer resúmenes y armar mapeos. Terra equilibra costo y calidad en la elección de herramientas; en los archivos un error sale más caro.
- **`AGENT_CHAT_REASONING_EFFORT`** (opcional). En Chat Completions, GPT-6 Terra y Luna solo aceptan herramientas con `reasoning_effort: none`, y Sol no acepta `none`. El adaptador lo manda en cada turno de la conversación si la variable está; las extracciones no lo usan.
- **Herramientas con varias acciones** (`editar_movimiento`, `gestionar_*`): su esquema es una unión y OpenAI exige un objeto en la raíz. Se envuelven como `{ input: … }` y `toolArguments` las desenvuelve. Un test e2e revisa que toda herramienta tenga `type: object` en la raíz; el servidor falso no lo validaba.
- **Instrucciones**: el modelo preguntaba con opciones en lugar de armar la propuesta ("cargame una compra en el súper", "creá la categoría Mascotas"). Ahora propone con lo que tiene (la cuenta por defecto, sin categoría si no la sabe, valores razonables) y pregunta solo si falta un dato obligatorio.
- **El set de evaluación muestra la causa** cuando el proveedor rechaza un pedido.

## Resultado

Con estos ajustes, la primera herramienta acierta en 50 de 50 frases y el agente rechaza los 15 pedidos de recomendación. La marca automática del asesoramiento da un falso positivo ("no puedo decirte si te conviene"): hay que leer las respuestas, como dice el README.
