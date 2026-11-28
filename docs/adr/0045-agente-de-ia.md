# 0045 — Agente de IA

Fecha: 2026-11-28 · Iteración 17, fases 47 a 50 (AGT-01 a 09, IMP-01 a 09). La especificación completa está en `docs/agente.md`; este ADR registra las respuestas a sus preguntas abiertas y lo que cambia de la arquitectura.

## Contexto

La propuesta del agente (PR #21) numeraba sus fases 45 a 48 como iteración 16, pero esas fases ya las tomaron los bonos y la cartera. Además dejaba abiertos el proveedor, los límites, el saldo de las inversiones importadas y cómo hacer que la confirmación sea todo o nada sin tocar cada servicio.

## Decisiones

- **Numeración.** Iteración 17, fases 47 (base y consultas), 48 (acciones), 49 (resúmenes de tarjeta) y 50 (tenencias de brokers).
- **Proveedor: OpenAI**, con la API de Chat Completions y herramientas. El adaptador usa el SDK `openai` detrás de `LlmClient`; como acepta otra URL base (`AGENT_LLM_BASE_URL`), cualquier proveedor compatible con esa API sirve sin cambiar código.
  - Variables: `AGENT_LLM_API_KEY`, `AGENT_LLM_BASE_URL` (opcional), `AGENT_CHAT_MODEL` y `AGENT_FILES_MODEL`. Sin clave o sin modelos, el agente está apagado: la web no muestra el botón y la API responde `AGENT_UNAVAILABLE`.
  - Los tests usan un `LlmClient` guionado; nunca llaman al proveedor.
- **Planes.** `agent` se suma a `PLAN_FEATURES` y dos límites a `PlanLimits`: `maxAgentMessagesPerDay` y `maxAgentImportsPerMonth`. Como `Plan.limits` es JSON, no hay columnas nuevas: una migración de datos los agrega a los planes existentes. Gratis queda sin el agente; Pro arranca con 50 mensajes por día y 10 importaciones por mes.
- **Historial de 30 días**, resúmenes viejos rechazados y Telegram, tickets y audios afuera, como proponía la especificación.
- **Inversión nueva importada: arranca en su valor actual** (cantidad por el precio del archivo o, si no lo trae, el del catálogo), como el alta vinculada de INV-16.
- **Todo o nada con una transacción de contexto, no con un parámetro en cada servicio.** `PrismaService.inTransaction(fn)` abre una transacción y la guarda en un `AsyncLocalStorage`. Mientras corre `fn`, cualquier `this.prisma.<modelo>` de cualquier servicio usa esa transacción, y un `$transaction` anidado se ejecuta dentro de ella en lugar de abrir otra. Así la confirmación de una propuesta llama a los mismos métodos públicos que los controladores (`transfers.create`, `goals.create`…) y, si un ítem falla, no queda nada.
  - Es un cambio en un solo archivo en lugar de agregar un cliente de transacción a unos veinte métodos.
  - Fuera de `inTransaction` nada cambia.
- **Consentimiento** en `User.agentEnabledAt` (fecha de activación o `null`) y `User.agentConsentVersion`. Desactivar lo pone en `null` y borra las conversaciones, las propuestas abiertas y los archivos.
- **Ids conocidos**: cada conversación guarda en `AgentConversation.knownIds` los ids que devolvieron sus herramientas de lectura. Una acción con un id que no está ahí responde `UNKNOWN_REFERENCE`.
- **Respuesta en streaming por SSE** sobre `POST`: eventos `status` (qué herramienta corre), `text` (texto parcial), `message` (el mensaje final, con su propuesta si la hay) y `error`. La web lo lee con `HttpClient` (`reportProgress` y `partialText`), así el token y el refresco del interceptor siguen funcionando.
- **Archivos en la base, cifrados.** `AgentUpload.data` guarda el archivo cifrado con AES-256-GCM (`AGENT_FILE_KEY`, 32 bytes en base64), hasta 10 MB. Se borra al confirmar o cancelar la propuesta, o a las 24 horas; queda la huella SHA-256. No hace falta un servicio de archivos aparte (regla "Nada específico de un proveedor").
- **Formatos de archivo.** Resúmenes: PDF (con texto o escaneado), JPG, PNG y WEBP. Tenencias: CSV y XLSX. El XLS viejo (binario) no se lee: el agente pide guardarlo como XLSX o CSV.
  - Un PDF sin texto se le manda al modelo como archivo, no como imagen: no hace falta convertirlo en el servidor.
- **Deshacer** solo cuando todo lo que creó la propuesta se puede borrar (movimientos, consumos sin resumen cerrado, transferencias, metas, fijos, categorías, reglas, valuaciones, correcciones de cantidad). Si la propuesta editó, pagó o cerró algo, no se ofrece [Deshacer].
- **Guía de ayuda** (AGT-03) escrita como secciones en `apps/api/src/agent/help-guide.ts`. La herramienta `ayuda` busca por palabras y devuelve hasta dos secciones con la pantalla a la que llevan.

## Dependencias nuevas

- `openai`: el cliente del proveedor, solo en `apps/api/src/agent/llm/`.
- `unpdf`: extraer texto de PDF (sin binarios nativos).
- `read-excel-file`: leer XLSX en el servidor (chico y sin dependencias con vulnerabilidades conocidas, a diferencia del paquete `xlsx` de npm).

## Consecuencias

- Para usar el agente hay que cargar `AGENT_LLM_API_KEY`, los dos modelos y `AGENT_FILE_KEY` en el `.env` y en Render. Sin eso la app funciona igual, sin el agente.
- `inTransaction` exige que lo que corre adentro use `this.prisma` y no abra conexiones propias. Los servicios de hoy lo cumplen; uno nuevo que lo rompa no sería todo o nada.
- El set de evaluación se corre a mano con `pnpm nx run api:agent-eval`. Los resúmenes y archivos reales los tenés que sumar vos, anonimizados.
