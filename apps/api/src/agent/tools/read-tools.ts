import { Injectable } from '@nestjs/common';
import {
  amountSchema,
  chargesQuerySchema,
  commitmentsQuerySchema,
  dashboardQuerySchema,
  instrumentsQuerySchema,
  investmentsQuerySchema,
  movementsQuerySchema,
  uuidSchema,
} from '@platin/contracts';
import { periodOf } from '@platin/domain';
import { z } from 'zod';
import { AccountsService } from '../../accounts/accounts.service';
import { CardsService } from '../../cards/cards.service';
import { ChargesService } from '../../cards/charges.service';
import { StatementsService } from '../../cards/statements.service';
import { CategoriesService } from '../../categories/categories.service';
import { CommitmentsService } from '../../commitments/commitments.service';
import { DashboardService } from '../../dashboard/dashboard.service';
import { FixedService } from '../../fixed/fixed.service';
import { GoalsService } from '../../goals/goals.service';
import { InvestmentsService } from '../../investments/investments.service';
import { MovementsService } from '../../movements/movements.service';
import { PlansService } from '../../plans/plans.service';
import { PricesService } from '../../prices/prices.service';
import { RatesService } from '../../rates/rates.service';
import { MerchantRulesService } from '../../text-entry/merchant-rules.service';
import { searchHelp } from '../help-guide';
import { type ReadTool, readTool } from './tool';

const none = z.object({});

/** AGT-02/03: what the agent can look up. Each tool calls the same service as its endpoint. */
@Injectable()
export class ReadTools {
  constructor(
    private readonly dashboard: DashboardService,
    private readonly movements: MovementsService,
    private readonly accounts: AccountsService,
    private readonly cards: CardsService,
    private readonly statements: StatementsService,
    private readonly charges: ChargesService,
    private readonly commitments: CommitmentsService,
    private readonly fixed: FixedService,
    private readonly goals: GoalsService,
    private readonly investments: InvestmentsService,
    private readonly prices: PricesService,
    private readonly rates: RatesService,
    private readonly categories: CategoriesService,
    private readonly rules: MerchantRulesService,
    private readonly plans: PlansService,
  ) {}

  all(): ReadTool[] {
    return [
      readTool({
        name: 'resumen_del_mes',
        description:
          'Libre del mes, ingresos, gastos, pendientes y cómo se llega al libre de un período (YYYY-MM; sin período, el mes actual).',
        input: dashboardQuerySchema,
        run: async ({ userId, today }, input) => {
          const period = input.period ?? periodOf(today);
          const [dashboard, summary] = await Promise.all([
            this.dashboard.get(userId, period),
            this.dashboard.summary(userId, period),
          ]);
          return { dashboard, summary };
        },
      }),
      readTool({
        name: 'buscar_movimientos',
        description:
          'Ingresos, gastos y transferencias con filtros: período (YYYY-MM), cuenta, apartado, tarjeta, categoría, tipo, estado (CONFIRMED, PENDING), texto del motivo, hasta una fecha o sin categoría. Devuelve hasta 50.',
        input: movementsQuerySchema
          .omit({ cursor: true, limit: true })
          .extend({ limit: z.number().int().min(1).max(50).default(30) }),
        run: ({ userId }, input) => this.movements.list(userId, input),
      }),
      readTool({
        name: 'listar_cuentas',
        description: 'Cuentas con sus apartados (saldo por moneda y reservas), saldos y alias.',
        input: none,
        run: ({ userId }) => this.accounts.list(userId),
      }),
      readTool({
        name: 'listar_tarjetas',
        description: 'Tarjetas con límite, días de cierre y vencimiento, últimos 4 dígitos y alias.',
        input: none,
        run: ({ userId }) => this.cards.list(userId),
      }),
      readTool({
        name: 'ver_resumenes',
        description:
          'Con cardId: los últimos resúmenes de esa tarjeta. Con statementId: el detalle de un resumen (consumos, cuotas, ajustes y pagos).',
        input: z
          .object({ cardId: uuidSchema.optional(), statementId: uuidSchema.optional() })
          .refine((value) => value.cardId || value.statementId, 'Indicá cardId o statementId'),
        run: ({ userId }, input) =>
          input.statementId
            ? this.statements.detail(userId, input.statementId)
            : this.cards.statementsOf(userId, input.cardId as string, { limit: 6 }),
      }),
      readTool({
        name: 'ver_cuotas',
        description: 'Cuotas activas de una tarjeta: cada compra en cuotas, en qué cuota va y cuánto falta.',
        input: z.object({ cardId: uuidSchema }),
        run: ({ userId }, input) => this.cards.activeInstallments(userId, input.cardId, true),
      }),
      readTool({
        name: 'buscar_consumos',
        description:
          'Historial de compras con tarjeta, con filtros: tarjeta, desde y hasta (YYYY-MM-DD), texto y estado.',
        input: chargesQuerySchema,
        run: ({ userId }, input) => this.charges.list(userId, input),
      }),
      readTool({
        name: 'proximos_compromisos',
        description:
          'Lo comprometido mes por mes desde el actual: resúmenes sin pagar, cuotas, fijos y programados, con su fecha y de dónde se pagan, y los ingresos esperados. Para "la semana que viene" pedí 1 o 2 meses y filtrá por fecha.',
        input: commitmentsQuerySchema,
        run: ({ userId }, input) => this.commitments.byMonth(userId, input.months),
      }),
      readTool({
        name: 'listar_fijos',
        description: 'Gastos e ingresos fijos con su monto vigente, día, cuenta o tarjeta y si están pausados.',
        input: none,
        run: ({ userId }) => this.fixed.list(userId),
      }),
      readTool({
        name: 'ver_metas',
        description:
          'Metas con su avance y los ahorros. Con goalId y monthly (monto por mes): cuándo se llega aportando eso.',
        input: z.object({ goalId: uuidSchema.optional(), monthly: amountSchema.optional() }),
        run: async ({ userId }, input) =>
          input.goalId && input.monthly
            ? this.goals.projection(userId, input.goalId, input.monthly)
            : { goals: await this.goals.list(userId), savings: await this.goals.savings(userId) },
      }),
      readTool({
        name: 'ver_inversiones',
        description:
          'Inversiones con cantidad, precio, valor, rendimiento y peso en la cartera; con accountId, solo las de esa cuenta.',
        input: investmentsQuerySchema,
        run: ({ userId }, input) => this.investments.overview(userId, input.accountId),
      }),
      readTool({
        name: 'buscar_instrumento',
        description:
          'Instrumentos del catálogo por tipo (CEDEAR, STOCK, MUTUAL_FUND, CRYPTO, BOND, CORPORATE_BOND) y ticker o nombre, con su último precio.',
        input: instrumentsQuerySchema,
        run: async (_context, input) => ({ items: await this.prices.search(input.type, input.q) }),
      }),
      readTool({
        name: 'cotizaciones',
        description: 'Cotizaciones del día del dólar (oficial, MEP, blue) y de las otras monedas.',
        input: none,
        run: () => this.rates.latest(),
      }),
      readTool({
        name: 'listar_categorias',
        description: 'Categorías de ingreso y gasto, y las reglas de comercio de la persona.',
        input: none,
        run: async ({ userId }) => ({
          categories: await this.categories.list(userId),
          rules: await this.rules.list(userId),
        }),
      }),
      readTool({
        name: 'mi_plan',
        description: 'El plan de la persona, sus límites y cuánto usa.',
        input: none,
        run: ({ userId }) => this.plans.myPlan(userId),
      }),
      readTool({
        name: 'ayuda',
        description:
          'La guía de ayuda de platin: cómo se hace algo en la app y a qué pantalla ir. Usala antes de explicar cómo se usa platin.',
        input: z.object({ pregunta: z.string().trim().min(2).max(200) }),
        run: async (_context, input) => {
          const sections = searchHelp(input.pregunta);
          return sections.length
            ? sections.map(({ title, body, path }) => ({ title, body, path }))
            : { result: 'No hay una sección de ayuda sobre eso.' };
        },
      }),
    ];
  }
}
