/** A message of the landing's sample chat (LAN-03). `amount` parts use the monospace font. */
export interface ChatMessage {
  from: 'me' | 'platin';
  parts: readonly { text: string; amount?: boolean; strong?: boolean; breakAfter?: boolean }[];
  /** Sample buttons under the message: drawn only, they do nothing. */
  buttons?: readonly string[];
}

/** A row of a sample list: `amount` in the monospace font, `note` under it. */
export interface SampleRow {
  title: string;
  detail: string;
  amount: string;
  note: string;
}

export const LANDING_TEXTS = {
  brand: 'platin',
  nav: 'Navegación de la página',
  /** LAN-04: the top bar links to each section. */
  sections: [
    { href: '#preguntas', label: 'Cómo funciona' },
    { href: '#inversiones', label: 'Inversiones' },
    { href: '#agente', label: 'Agente' },
    { href: '#integraciones', label: 'Integraciones' },
    { href: '#planes', label: 'Planes' },
  ],
  plans: 'Planes',
  login: 'Ingresar',
  register: 'Crear cuenta',
  openApp: 'Ir a la app',
  registerFree: 'Crear cuenta gratis',
  faceLabel: 'La cara de platin guiñando un ojo',
  taglineTop: 'Tu plata,',
  taglineBottom: 'más clara.',
  pitch:
    'Preguntale a platin por tu plata, pedile que cargue un gasto o pasale el resumen de la tarjeta. Cuentas, cuotas, metas e inversiones, en pesos, dólares y la moneda que uses.',
  /** LAN-04: the hero's chat box. The field is a link to sign up: it doesn't talk. */
  heroChat: {
    question: '¿Me alcanza para pagar todo este mes?',
    answer: [
      { text: 'Casi. Mercado Pago llega con ' },
      { text: '$ 192.628', amount: true },
      { text: ' de sobra, pero a Santander le faltan ' },
      { text: '$ 74.066', amount: true, short: true },
      { text: ' para lo que vence este mes.' },
    ] as readonly { text: string; amount?: boolean; short?: boolean }[],
    placeholder: 'Preguntale a platin…',
    button: 'Crear cuenta',
    suggestionsLabel: 'Preguntas de ejemplo',
    suggestions: [
      '¿Qué pago la semana que viene?',
      'Cargame 15000 de súper',
      'Subir resumen de la Visa',
    ],
  },
  stickers: {
    expenseLabel: 'Supermercado',
    expenseAmount: '− $ 18.500',
    installmentsLabel: 'Heladera',
    installmentsCount: '4 de 12',
    portfolioLabel: 'Cartera',
    portfolioDetail: ' · FCI, CEDEARs y bonos',
    portfolioAmount: '$ 6.240.000',
    mercadoPago: 'Mercado Pago · Café',
    mercadoPagoAmount: '−$ 3.200',
    reserveLabel: 'Reserva en dólares',
    reserveAmount: 'USD 670',
  },
  questionsTitle: 'Lo que te preguntás cada mes, platin te lo contesta con números.',
  free: {
    title: '¿Cuánto me queda libre este mes?',
    body: 'Lo que hay en tus cuentas y lo que vas a cobrar, menos lo que tenés que pagar este mes: resúmenes de tarjeta, cuotas y fijos. Un solo número, y cuánto podés gastar por día.',
    amount: '$ 412.300',
    perDayPrefix: '≈ ',
    perDayAmount: '$ 17.179',
    perDaySuffix: ' por día hasta fin de mes',
    barAria: 'Para pagar este mes 60 %, libre 40 %',
    spent: 'Para pagar',
    left: 'Libre',
  },
  installments: {
    title: '¿Cuándo termino de pagar las cuotas?',
    body: 'Cargás la compra una vez y cae sola en los resúmenes de tu tarjeta. Ves cuántas cuotas quedan y qué mes se libera cada una.',
    chartAria: 'Cuotas por mes: bajan a medida que terminan los planes',
  },
  enough: {
    title: '¿Me alcanza para pagar todo?',
    body: 'Cada cuenta con lo que tiene y lo que paga este mes: tarjetas, fijos y lo que programaste. Si alguna no llega, te dice cuánto le falta, antes de que venza.',
    pays: 'Paga ',
    thisMonth: ' este mes',
    rows: [
      {
        account: 'Mercado Pago',
        balance: '$ 459.880',
        pays: '$ 267.252',
        status: 'todo alcanza',
        short: false,
      },
      {
        account: 'Santander',
        balance: '$ 900',
        pays: '$ 74.966',
        status: 'te faltan $ 74.066',
        short: true,
      },
    ],
  },
  fixed: {
    title: '¿Ya pagué el alquiler este mes?',
    body: 'Alquiler, sueldo y suscripciones aparecen solos cada mes. Los confirmás con un toque y no se te pasa ninguno.',
    rows: [
      { label: 'Sueldo', value: '+ $ 1.850.000', kind: 'income' },
      { label: 'Alquiler', value: '− $ 380.000', kind: 'expense' },
      { label: 'Spotify', value: 'Confirmar', kind: 'pending' },
    ],
  },
  /**
   * LAN-04: a sample portfolio. It describes what the person holds, never what to buy
   * (rule "Asesoramiento" of docs/agente.md). Dates are relative so the sample never goes stale.
   */
  investments: {
    badge: 'Incluido en Pro',
    title: 'Tus inversiones, con el precio de hoy.',
    body: 'Vinculás tus FCI, CEDEARs, acciones, bonos, ONs y cripto con la cantidad que tenés, y el valor se actualiza solo. El plazo fijo se calcula día a día. Ves cuánto pesa cada cosa en tu cartera y cómo evolucionó.',
    kindsLabel: 'Tipos de inversión',
    kinds: ['FCI', 'CEDEARs', 'Acciones', 'Bonos y ONs', 'Cripto', 'Plazo fijo'],
    donutAria: 'Cartera: FCI 38 %, CEDEARs 27 %, bonos 20 %, plazo fijo 15 %',
    totalLabel: 'Cartera total',
    total: '$ 6.240.000',
    where: 'en Santander y Balanz',
    rows: [
      {
        title: 'Super Ahorro $ · Clase A',
        detail: 'FCI · 150.312 cuotapartes',
        amount: '$ 2.371.200',
        note: 'Precio de hoy',
      },
      {
        title: 'AAPL',
        detail: 'CEDEAR · 60 certificados',
        amount: '$ 1.684.800',
        note: 'Precio de hoy',
      },
      {
        title: 'GD46',
        detail: 'Bono · 1.200 nominales',
        amount: '$ 1.248.000',
        note: 'Precio de hoy',
      },
      {
        title: 'Plazo fijo Santander',
        detail: '30 % TNA · vence en 14 días',
        amount: '$ 936.000',
        note: 'Calculado hoy',
      },
    ] satisfies SampleRow[],
  },
  /** LAN-04: the agent, with two sample conversations in tabs. */
  agent: {
    badge: 'Nuevo · Incluido en Pro',
    title: 'Preguntale a platin.',
    body: 'Un agente dentro de la app que conoce tus cuentas. Además de contestarte, carga lo que le pedís y lee el resumen de la tarjeta. Nada se guarda hasta que tocás Confirmar.',
    tabsLabel: 'Qué hace el agente',
    tabs: [
      { id: 'cargar', label: 'Cargar' },
      { id: 'importar', label: 'Importar resumen' },
    ],
    load: {
      /** Read instead of the drawn conversation, which is hidden from screen readers. */
      summary:
        'Ejemplo: escribís «pagué 3500 de café y 12000 de nafta con la visa» y platin te propone dos ítems para confirmar: un gasto de $ 3.500 en Café, en efectivo, y un consumo de $ 12.000 en Combustible con la Visa, en 1 pago. Nada se guarda hasta que confirmás.',
      message: 'pagué 3500 de café y 12000 de nafta con la visa',
      reply: 'Te armé esto. Marcá lo que querés guardar:',
      proposal: 'Propuesta · 2 ítems',
      items: [
        { title: 'Gasto · Café', detail: 'Efectivo · hoy', amount: '$ 3.500' },
        { title: 'Consumo · Combustible', detail: 'Visa · 1 pago · hoy', amount: '$ 12.000' },
      ],
      buttons: ['Confirmar', 'Editar', 'Cancelar'],
    },
    import: {
      summary:
        'Ejemplo: le pasás el PDF del resumen de la Visa y platin lo compara con lo que ya cargaste. Coto, Shell y la cuota 4 de 12 de Frávega ya estaban cargados; Netflix por USD 12,99 y la cuota 3 de 6 de Garbarino son nuevos, y el impuesto de sellos de $ 1.250 queda como ajuste al cerrar el resumen.',
      file: 'resumen-visa.pdf',
      reply:
        'Es el resumen de tu Visa •••• 4821 que cierra este mes. Ya tenías cargados 3 consumos; hay 2 nuevos:',
      headLine: 'Línea del resumen',
      headLineShort: 'Línea y estado',
      headAmount: 'Monto',
      headStatus: 'Estado',
      rows: [
        { line: 'Coto', amount: '$ 45.200', status: 'loaded' },
        { line: 'Shell', amount: '$ 18.000', status: 'loaded' },
        { line: 'Frávega · cuota 4 de 12', amount: '$ 33.333,33', status: 'loaded' },
        { line: 'Netflix', amount: 'USD 12,99', status: 'new' },
        { line: 'Garbarino · cuota 3 de 6', amount: '$ 25.000', status: 'new' },
        { line: 'Impuesto de sellos', amount: '$ 1.250', status: 'adjustment' },
      ],
      statuses: { loaded: 'Ya cargado', new: 'Nuevo', adjustment: 'Ajuste al cerrar' },
      buttons: ['Cargar 2 y cerrar el resumen', 'Revisar'],
    },
    footnote:
      'También importa la tenencia de tu broker en CSV o Excel. Describe y calcula; no da consejos de inversión.',
  },
  /** LAN-04: integrations, in two tabs. */
  integrations: {
    title: 'Conectá platin con lo que ya usás.',
    tabsLabel: 'Integraciones',
    tabs: [
      { id: 'chat', label: 'Telegram · WhatsApp' },
      { id: 'mercado-pago', label: 'Mercado Pago' },
    ],
  },
  chat: {
    title: 'Cargá un gasto mandando un mensaje.',
    body: 'Escribilo como te sale. platin te muestra lo que entendió y lo guarda cuando confirmás. Sin abrir la app.',
    steps: [
      'Vinculás tu cuenta desde el perfil.',
      'Mandás el gasto en una línea.',
      'Confirmás con un toque.',
    ],
    stepsShort: 'Vinculás tu cuenta, mandás el gasto y confirmás.',
    channelsLabel: 'Canales',
    channels: [
      { name: 'Telegram · disponible', available: true },
      { name: 'WhatsApp · próximamente', available: false },
    ],
    botName: 'platin',
    botKind: 'bot',
    inputHint: 'Escribí un gasto…',
    /** Read instead of the drawn conversation, which is hidden from screen readers. */
    summary:
      'Ejemplo de conversación: escribís «super 45k visa 3c» y platin entiende un gasto de $ 45.000 en Supermercado con la Visa, en 3 cuotas de $ 15.000, hoy. Cuando confirmás, lo guarda y te dice que te quedan $ 412.300 este mes. Si mandás /libre, te contesta que podés gastar unos $ 17.179 por día hasta fin de mes.',
    messages: [
      { from: 'me', parts: [{ text: 'super 45k visa 3c', amount: true }] },
      {
        from: 'platin',
        parts: [
          { text: 'Gasto', strong: true },
          { text: ' · ' },
          { text: '$ 45.000', amount: true },
          { text: ' · Supermercado', breakAfter: true },
          { text: 'Visa · 3 cuotas de ' },
          { text: '$ 15.000', amount: true },
          { text: ' · hoy' },
        ],
        buttons: ['Confirmar', 'Cambiar categoría', 'Cancelar'],
      },
      {
        from: 'platin',
        parts: [
          { text: 'Guardado. Te quedan ' },
          { text: '$ 412.300', amount: true },
          { text: ' este mes.' },
        ],
      },
      { from: 'me', parts: [{ text: '/libre', amount: true }] },
      {
        from: 'platin',
        parts: [
          { text: '≈ ' },
          { text: '$ 17.179', amount: true },
          { text: ' por día hasta fin de mes.' },
        ],
      },
    ] as readonly ChatMessage[],
  },
  mercadoPago: {
    badge: 'Nuevo',
    title: 'Tus movimientos de Mercado Pago, solos.',
    body: 'Conectás tu cuenta una vez y cada pago, transferencia o movimiento a una reserva aparece en platin en segundos, con su categoría. Lo que no reconoce te lo deja para categorizar.',
    steps: [
      'Conectás Mercado Pago desde el perfil.',
      'Pagás, transferís o reservás como siempre.',
      'Aparece en Movimientos, ya categorizado.',
    ],
    listTitle: 'Mercado Pago',
    connected: 'Conectado · hace 2 min',
    listLabel: 'Movimientos de ejemplo',
    rows: [
      {
        title: 'Café Martínez',
        detail: 'Pago con QR · Café',
        amount: '− $ 3.200',
        note: 'Categorizado solo',
        kind: 'categorized',
      },
      {
        title: 'Transferencia de Acme SA',
        detail: 'Ingreso · Sueldo',
        amount: '+ $ 1.850.000',
        note: 'Categorizado solo',
        kind: 'income',
      },
      {
        title: 'Transferencia a Juan Pérez',
        detail: 'Sin regla todavía',
        amount: '− $ 25.000',
        note: 'Para categorizar',
        kind: 'pending',
      },
      {
        title: 'A la reserva Vacaciones',
        detail: 'Transferencia entre tus apartados',
        amount: '$ 50.000',
        note: 'No es un gasto',
        kind: 'transfer',
      },
    ] as const,
  },
  closingTitle: 'En un minuto sabés cuánto te queda.',
  closingBody:
    'Cargá tus cuentas con el saldo de hoy o conectá Mercado Pago, y platin te dice tu libre del mes. Es gratis.',
  footerTagline: 'Tu plata, más clara.',
  footerMade: 'Hecho en Argentina',
} as const;
