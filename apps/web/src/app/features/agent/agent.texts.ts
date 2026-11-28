/** Texts of the agent (iteration 17). */
export const AGENT_TEXTS = {
  title: 'Agente',
  open: 'Abrir el agente',
  close: 'Cerrar el agente',
  newConversation: 'Nueva conversación',
  intro: 'Preguntame por tu plata o cómo se hace algo en platin.',
  examples: [
    '¿Qué gastos tengo la semana que viene?',
    '¿Cuánto me queda libre este mes?',
    '¿Cómo cargo una compra en cuotas ya empezada?',
  ],
  placeholder: 'Escribí tu pregunta',
  send: 'Enviar',
  you: 'Vos',
  agent: 'Agente',
  thinking: 'Pensando…',
  failed: 'No pude responder. Probá de nuevo en un rato.',
  retry: 'Probar de nuevo',
  usage: (used: number, limit: number) => `${used} de ${limit} hoy`,
  limitReached: (limit: number) =>
    `Llegaste a los ${limit} mensajes de hoy. Mañana podés seguir; mientras tanto, cargá a mano como siempre.`,
  /** What a tool is doing while it runs. */
  tools: {
    resumen_del_mes: 'Mirando el mes…',
    buscar_movimientos: 'Buscando movimientos…',
    listar_cuentas: 'Mirando tus cuentas…',
    listar_tarjetas: 'Mirando tus tarjetas…',
    ver_resumenes: 'Mirando los resúmenes…',
    ver_cuotas: 'Mirando las cuotas…',
    buscar_consumos: 'Buscando compras…',
    proximos_compromisos: 'Mirando lo que viene…',
    listar_fijos: 'Mirando los fijos…',
    ver_metas: 'Mirando tus metas…',
    ver_inversiones: 'Mirando tus inversiones…',
    buscar_instrumento: 'Buscando el instrumento…',
    cotizaciones: 'Mirando las cotizaciones…',
    listar_categorias: 'Mirando las categorías…',
    mi_plan: 'Mirando tu plan…',
    ayuda: 'Buscando en la ayuda…',
  } as Record<string, string>,
  working: 'Trabajando…',
  /** AGT-07: the consent, before turning it on. */
  activation: {
    title: 'Antes de empezar',
    what: 'Qué se envía',
    whatBody:
      'Lo que escribís y los datos que el agente consulta para responderte (por ejemplo, tus movimientos del mes si preguntás por ellos). Nunca toda tu cuenta de una vez.',
    who: 'A quién',
    whoBody: (provider: string) =>
      `A ${provider}, un proveedor de inteligencia artificial que procesa los datos fuera de Argentina. No los usa para entrenar sus modelos.`,
    why: 'Para qué',
    whyBody:
      'Solo para responderte. Las conversaciones se guardan 30 días y las podés borrar cuando quieras desde Perfil › Agente.',
    advice: 'El agente describe y calcula, pero no da consejos de inversión.',
    accept: 'Acepto y activo el agente',
    decline: 'Ahora no',
  },
  unavailable: 'El agente no está disponible en este momento.',
  /** Perfil › Agente (AGT-07 to 09). */
  settings: {
    title: 'Agente',
    off: 'El agente está apagado. Al activarlo, aceptás enviar datos al proveedor de IA.',
    on: (date: string) => `Activado el ${date}.`,
    activate: 'Activar',
    deactivate: 'Desactivar',
    deactivateHint: 'Al desactivarlo se borran todas las conversaciones.',
    usageToday: (used: number, limit: number | null) =>
      limit === null ? `${used} mensajes hoy` : `${used} de ${limit} mensajes hoy`,
    history: 'Conversaciones de los últimos 30 días',
    empty: 'Todavía no hay conversaciones.',
    open: (title: string) => `Abrir "${title}"`,
    removeOne: (title: string) => `Borrar "${title}"`,
    removeAll: 'Borrar todas',
  },
};

/** The message of an error code of the agent. */
export const AGENT_ERRORS: Record<string, string> = {
  AGENT_PROVIDER_ERROR: 'El proveedor de IA no respondió. Probá de nuevo en un rato.',
  AGENT_UNAVAILABLE: 'El agente no está disponible en este momento.',
  AGENT_NOT_ENABLED: 'Activá el agente para usarlo.',
  FEATURE_NOT_IN_PLAN: 'Tu plan no incluye el agente.',
};
