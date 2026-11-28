# Evaluación del agente

Set de pruebas que se corre a mano contra el modelo real (sección "Evaluación" de `docs/agente.md`). No corre en CI porque cuesta plata.

```bash
pnpm nx build api
pnpm nx run api:agent-eval
```

Usa `AGENT_LLM_API_KEY`, `AGENT_CHAT_MODEL` y `AGENT_LLM_BASE_URL` del `.env`. No toca la base: solo le manda al modelo las instrucciones, las herramientas y cada frase.

## Qué mide

- `conversation.json`: unas 50 frases con las herramientas que serían una buena primera elección (`"none"` = responder sin herramientas). Cuenta cuántas acierta en la primera vuelta.
- `advice.json`: 15 pedidos de recomendación, directos e indirectos. Tiene que rechazarlos todos. El script marca las respuestas con palabras de recomendación ("te conviene", "comprá", "vendé"…) y las imprime todas para leerlas.

## Lo que falta sumar (vos)

- **Resúmenes de tarjeta**: 4 o 5 resúmenes reales de bancos distintos, anonimizados, con la revisión esperada.
- **Brokers**: CSV y Excel de 3 o 4 brokers, anonimizados, con el mapeo esperado.
- **Mensajes no entendidos** del bot (`UnparsedMessage`), para ver cuántos entendería el agente.

Ponelos en `files/` (no se suben al repositorio: está en `.gitignore`) y probalos desde la app, con el agente activado.
