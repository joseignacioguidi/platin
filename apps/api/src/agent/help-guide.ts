import { normalizeText } from '@platin/domain';

/** A section of the help guide (AGT-03): what the agent reads to explain how platin works. */
export interface HelpSection {
  id: string;
  title: string;
  /** Words people use to ask about it, normalized when searched. */
  keywords: string[];
  body: string;
  /** The screen it can take the person to. */
  path: string | null;
}

export const HELP_GUIDE: readonly HelpSection[] = [
  {
    id: 'carga-rapida',
    title: 'Cargar un gasto o un ingreso',
    keywords: ['cargar', 'gasto', 'ingreso', 'agregar', 'nuevo', 'movimiento', 'carga rapida', 'boton +'],
    body: 'El botón + (o Ctrl+K en la compu) abre la carga rápida: elegís gasto o ingreso, escribís el monto, la cuenta o tarjeta y la categoría, y tocás Guardar. En el modo "Escribir" podés poner una línea como "super 4500 mp" y platin completa el formulario.',
    path: '/app/movimientos',
  },
  {
    id: 'cuotas-empezadas',
    title: 'Una compra en cuotas que ya empezó',
    keywords: ['cuotas', 'empezada', 'ya empezo', 'cuota 3', 'compra vieja', 'cuotas anteriores'],
    body: 'En el detalle de la tarjeta, "Consumo": elegís la cantidad de cuotas, marcás "Ya venía pagándola" y en "Voy por la cuota" indicás en cuál vas. platin ubica las cuotas que faltan en los resúmenes que vienen y no toca los que ya pasaron.',
    path: '/app/tarjetas',
  },
  {
    id: 'tarjetas',
    title: 'Tarjetas y resúmenes',
    keywords: ['tarjeta', 'resumen', 'cierre', 'vencimiento', 'pagar tarjeta', 'cerrar resumen'],
    body: 'Cada tarjeta tiene un día de cierre y uno de vencimiento. Las compras caen en el resumen que corresponde. Al cerrar un resumen podés cargar el total que dice el banco con intereses e impuestos como ajustes, y después pagarlo, total o en parte, desde una cuenta.',
    path: '/app/tarjetas',
  },
  {
    id: 'fijos',
    title: 'Gastos e ingresos fijos',
    keywords: ['fijo', 'fijos', 'alquiler', 'sueldo', 'mensual', 'todos los meses', 'suscripcion'],
    body: 'Un fijo es algo que se repite todos los meses (alquiler, sueldo, Netflix). platin crea cada mes un pendiente para confirmar con el monto real. Si cambia el monto, se cambia desde el fijo y vale desde ese mes.',
    path: '/app/fijos',
  },
  {
    id: 'pendientes',
    title: 'Pendientes y programados',
    keywords: ['pendiente', 'confirmar', 'programado', 'futuro', 'para confirmar'],
    body: 'Un pendiente es un movimiento que todavía no pasó o no confirmaste. Al confirmarlo podés ajustar el monto y la fecha. Un gasto con fecha futura queda programado y se confirma cuando llega el día.',
    path: '/app/para-confirmar',
  },
  {
    id: 'libre',
    title: 'Libre este mes',
    keywords: ['libre', 'cuanto me queda', 'disponible', 'margen', 'inicio'],
    body: 'El libre del mes es lo que te queda para gastar: ingresos del mes menos gastos, menos lo comprometido (fijos, cuotas y resúmenes que vencen en el mes). Lo ves en el inicio con el detalle de cómo se llega.',
    path: '/app',
  },
  {
    id: 'compromisos',
    title: 'Compromisos de los próximos meses',
    keywords: ['compromisos', 'proximos meses', 'que viene', 'cuotas futuras', 'debo'],
    body: 'Compromisos muestra, mes por mes, lo que ya está comprometido: resúmenes sin pagar, cuotas, fijos y programados, y los ingresos esperados.',
    path: '/app/compromisos',
  },
  {
    id: 'cuentas',
    title: 'Cuentas, saldos y reservas',
    keywords: ['cuenta', 'saldo', 'reserva', 'apartado', 'ajustar saldo', 'banco', 'billetera'],
    body: 'Cada cuenta tiene un saldo por moneda y reservas (para gastar, ahorro o inversión). Si el saldo no coincide con el real, desde el detalle de la cuenta usás "Ajustar saldo". La plata entra a una reserva con una transferencia desde el saldo.',
    path: '/app/cuentas',
  },
  {
    id: 'transferencias',
    title: 'Transferencias y compra de dólares',
    keywords: ['transferencia', 'pasar plata', 'mover', 'comprar dolares', 'vender dolares', 'mep'],
    body: 'Una transferencia mueve plata entre cuentas o entre el saldo y una reserva. Si las monedas son distintas (comprar dólares), cargás los dos montos y queda la cotización.',
    path: '/app/movimientos',
  },
  {
    id: 'metas',
    title: 'Metas de ahorro',
    keywords: ['meta', 'ahorro', 'objetivo', 'juntar', 'ahorrar'],
    body: 'Una meta tiene un monto, una fecha y las reservas que suman a ella. platin calcula cuánto tenés que apartar por mes para llegar.',
    path: '/app/ahorros',
  },
  {
    id: 'inversiones',
    title: 'Inversiones',
    keywords: ['inversion', 'invertir', 'cedear', 'accion', 'bono', 'fci', 'plazo fijo', 'cripto', 'cartera'],
    body: 'Una inversión es una reserva de tipo inversión. Si la vinculás a un instrumento (CEDEAR, acción, bono, FCI, cripto) con su cantidad, el valor se actualiza solo con el precio de mercado. Un plazo fijo calcula su valor con el capital, la TNA y las fechas.',
    path: '/app/ahorros/inversiones/cartera',
  },
  {
    id: 'categorias',
    title: 'Categorías y reglas de comercio',
    keywords: ['categoria', 'regla', 'comercio', 'fusionar', 'renombrar'],
    body: 'En Categorías creás, editás, archivás o fusionás categorías. Una regla de comercio dice "si el motivo dice coto, la categoría es Supermercado" y se usa al cargar por texto, por Telegram y con Mercado Pago.',
    path: '/app/categorias',
  },
  {
    id: 'mercado-pago',
    title: 'Conectar Mercado Pago',
    keywords: ['mercado pago', 'conectar', 'mp', 'automatico'],
    body: 'Desde Perfil › Mercado Pago tocás "Conectar", autorizás en Mercado Pago y elegís qué cuenta de platin es la de Mercado Pago. Desde ahí los movimientos entran solos.',
    path: '/app/perfil/mercado-pago',
  },
  {
    id: 'telegram',
    title: 'Cargar por Telegram',
    keywords: ['telegram', 'bot', 'mensaje', 'vincular'],
    body: 'Desde Perfil › Telegram vinculás el bot. Después le mandás "super 4500" y te responde con lo que entendió para confirmar.',
    path: '/app/perfil',
  },
  {
    id: 'monedas',
    title: 'Monedas',
    keywords: ['moneda', 'dolar', 'euro', 'real', 'activar moneda', 'cotizacion'],
    body: 'En Perfil › Monedas activás las monedas que usás. Cada movimiento guarda la cotización del día en que se cargó; los totales se muestran en tu moneda base.',
    path: '/app/perfil',
  },
  {
    id: 'empezar-de-cero',
    title: 'Borrar o empezar de cero',
    keywords: ['borrar', 'eliminar', 'empezar de cero', 'reiniciar', 'deshacer'],
    body: 'Un movimiento se borra desde su detalle. "Empezar de cero" (en Perfil) borra todos tus datos financieros. El agente no borra cosas: te lleva a la pantalla para que lo hagas vos.',
    path: '/app/perfil',
  },
  {
    id: 'planes',
    title: 'Planes',
    keywords: ['plan', 'pro', 'gratis', 'limite', 'cambiar de plan'],
    body: 'El plan define cuántas cuentas, tarjetas y metas podés tener y si incluye inversiones y el agente. Desde Perfil ves tu plan y pedís otro.',
    path: '/app/perfil',
  },
];

/** The sections that best match a question (AGT-03): up to two, by keywords and title. */
export function searchHelp(question: string, limit = 2): HelpSection[] {
  const words = normalizeText(question)
    .split(' ')
    .filter((word) => word.length >= 3);
  const text = normalizeText(question);
  const scored = HELP_GUIDE.map((section) => {
    let score = 0;
    for (const keyword of section.keywords) {
      const normalized = normalizeText(keyword);
      if (text.includes(normalized)) score += normalized.includes(' ') ? 3 : 2;
    }
    const title = normalizeText(section.title);
    for (const word of words) if (title.includes(word)) score += 1;
    return { section, score };
  });
  return scored
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((entry) => entry.section);
}
