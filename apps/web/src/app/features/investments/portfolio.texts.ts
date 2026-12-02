/** INV-17: the portfolio of an account and of all of them. */
export const PORTFOLIO_TEXTS = {
  row: 'Cartera',
  open: (account: string) => `Ver la cartera de ${account}`,
  positions: (count: number) => (count === 1 ? '1 posición' : `${count} posiciones`),
  card: (account: string) => `Cartera ${account}`,
  seeAll: 'Ver cartera completa',
  title: 'Cartera',
  accountTitle: (account: string) => `Cartera ${account}`,
  pageTitle: 'Cartera · platin',
  accountPageTitle: (account: string) => `Cartera ${account} · platin`,
  backToInvestments: 'Volver a Inversiones',
  backToAccount: (account: string) => `Volver a ${account}`,
  value: 'Valor de la cartera',
  over: (amount: string) => `sobre ${amount} invertidos`,
  composition: 'Por tipo',
  compositionTotal: 'Total',
  byCurrency: 'Por moneda',
  byAccount: 'Por cuenta',
  evolution: 'Evolución',
  evolutionLabel: 'Valor de la cartera a fin de cada mes y hoy',
  evolutionValue: 'Valor',
  evolutionInvested: 'Invertido',
  evolutionHint: 'La línea punteada es lo que invertiste; la diferencia es el rendimiento.',
  evolutionEmpty: 'Todavía no hay meses cerrados para mostrar.',
  positionsTitle: 'Posiciones',
  /** Issue #28: search and filters of the positions. */
  search: 'Buscar por nombre o ticker',
  byType: 'Filtrar por tipo',
  allTypes: 'Todas',
  byCurrencyFilter: 'Filtrar por moneda',
  sortBy: 'Ordenar por',
  sorts: { value: 'Valor', yield: 'Rendimiento', weight: '% de la cartera', name: 'Nombre' },
  matching: (shown: number, total: number) =>
    shown === total
      ? total === 1
        ? '1 posición'
        : `${total} posiciones`
      : `${shown} de ${total} posiciones`,
  clear: 'Limpiar filtros',
  noMatch: 'Ninguna posición coincide con la búsqueda.',
  weight: (percent: string) => `${percent} de la cartera`,
  unvalued: (currencies: string) =>
    `No hay cotización de ${currencies}: esas posiciones no suman al total.`,
  newInvestment: '+ Nueva inversión',
  empty: 'Esta cuenta no tiene inversiones.',
  today: 'Hoy',
} as const;
