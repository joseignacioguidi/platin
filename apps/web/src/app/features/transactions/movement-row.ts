import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import type { Movement } from '@platin/contracts';
import { type Currency, parseLocalDate, parsePeriod } from '@platin/domain';
import {
  formatPeriodShort,
  formatShortDay,
  formatRate,
  HideAmounts,
  moneyText,
  PL_CURRENCY_NAMES,
  PlListItem,
  PlMoney,
  PlTone,
} from '@platin/web-ui';
import { Today } from '../../core/today';
import { TRANSACTIONS_TEXTS } from './transactions.texts';

/**
 * "Mercado Pago" (or "Mercado Pago · USD") for its balance, "Mercado Pago · Auto" for a reserve.
 * The API always names an account balance "Disponible" (iteration 6).
 */
export function pocketPlace(pocket: {
  name: string;
  accountName: string;
  currency: string;
}): string {
  if (pocket.name !== 'Disponible') return `${pocket.accountName} · ${pocket.name}`;
  return pocket.currency === 'ARS'
    ? pocket.accountName
    : `${pocket.accountName} · ${pocket.currency}`;
}

const INTENT_ICONS: Record<'SAVE' | 'INVEST' | 'REDEEM', { icon: string; tone: PlTone }> = {
  SAVE: { icon: 'piggy-bank', tone: 'savings' },
  INVEST: { icon: 'trending-up', tone: 'card' },
  REDEEM: { icon: 'arrow-down-to-line', tone: 'transfer' },
};

interface RowView {
  heading: string;
  subtitle: string;
  icon: string;
  tone: PlTone;
  pending: boolean;
  /** Badge text of a pending movement: "Pendiente" or "Programado · 20/11" (MOV-08). */
  badge?: string | null;
  /** The heading is a sentence that may take two lines. */
  wrap?: boolean;
  lines: { sign: '-' | '+' | ''; amount: string; currency: Currency; positive: boolean }[];
}

/** One movement as in the Movimientos mockup: tinted icon, title, subtitle and signed amounts. */
@Component({
  selector: 'pl-movement-row',
  imports: [PlListItem, PlMoney],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <pl-list-item
      [heading]="view().heading"
      [subtitle]="subtitle()"
      [icon]="icons() ? view().icon : null"
      [tone]="view().tone"
      [wrap]="!!view().wrap"
    >
      @if (view().pending && view().badge !== null) {
        <span badge class="rounded-full bg-pending px-2.5 py-0.5 text-xs font-semibold text-ink">
          {{ view().badge ?? texts.pending }}
        </span>
      }
      @for (line of view().lines; track $index) {
        <span
          class="font-amount inline-flex gap-[1ch] whitespace-nowrap"
          [class.text-[17px]]="$first"
          [class.text-sm]="!$first"
          [class.text-brand-strong]="line.positive"
          [class.text-muted]="view().pending"
        >
          <span>{{ line.sign }}</span>
          <pl-money [amount]="line.amount" [currency]="line.currency" sign="never" />
        </span>
      }
    </pl-list-item>
  `,
})
export class MovementRow {
  readonly movement = input.required<Movement>();
  /** The pocket the list belongs to, if any: transfers into it read as money in. */
  readonly pocketId = input<string | null>(null);
  /** The home's last movements go without category icons (DAS-07). */
  readonly icons = input(true);
  /** Adds when it was ("hoy", "ayer", "3 nov") to the subtitle, outside a list grouped by day. */
  readonly dated = input(false);
  private readonly today = inject(Today);
  protected readonly texts = TRANSACTIONS_TEXTS;
  private readonly hideAmounts = inject(HideAmounts);

  protected readonly view = computed<RowView>(() => {
    const m = this.movement();
    if (m.kind === 'CARD_CHARGE') {
      const plan =
        m.installmentsCount > 1 ? ` · ${this.texts.inInstallments(m.installmentsCount)}` : '';
      return {
        heading: m.description,
        subtitle: `${m.category.name} · ${m.card.name}${plan}`,
        icon: m.category.icon,
        tone: 'card',
        pending: false,
        lines: [{ sign: '-', amount: m.totalAmount, currency: m.currency, positive: false }],
      };
    }
    if (m.kind === 'TRANSFER' && m.statement) {
      return {
        heading:
          m.description && m.description !== 'Pago de tarjeta'
            ? m.description
            : this.texts.cardPayment(m.statement.cardName),
        subtitle: `${pocketPlace(m.fromPocket)} → ${this.texts.statementOf(formatPeriodShort(parsePeriod(m.statement.period)))}`,
        icon: 'credit-card',
        tone: 'transfer',
        pending: false,
        lines: [{ sign: '-', amount: m.amountOut, currency: m.currencyOut, positive: false }],
      };
    }
    if (m.kind === 'TRANSFER') {
      const to = m.toPocket;
      // Inside one account the account name is said once: "Mercado Pago → Auto".
      const route =
        to && to.accountId === m.fromPocket.accountId
          ? `${pocketPlace(m.fromPocket)} → ${to.name === 'Disponible' ? pocketPlace(to) : to.name}`
          : `${pocketPlace(m.fromPocket)} → ${to ? pocketPlace(to) : ''}`;
      // Seen from the pocket that receives it, a transfer is money in.
      const incoming = !!to && to.id === this.pocketId();
      const rate = m.impliedRate
        ? ` · ${formatRate(m.currencyOut, m.currencyIn, m.impliedRate)}`
        : '';
      const cross = m.currencyIn !== m.currencyOut;
      // Investing or redeeming reads as a sentence even between currencies (MOV-07).
      const investment = to && (m.intent === 'INVEST' || m.intent === 'REDEEM') ? m.intent : null;
      const intent = investment ?? (!cross && m.intent === 'SAVE' ? m.intent : null);
      const amount = moneyText(m.amountOut, m.currencyOut, this.hideAmounts.hidden());
      const heading =
        investment === 'INVEST' && to
          ? this.texts.invested(amount, to.name)
          : investment === 'REDEEM'
            ? m.payout
              ? this.texts.payout(amount, m.fromPocket.name)
              : this.texts.redeemed(amount, m.fromPocket.name)
            : m.description ||
              (intent
                ? this.texts.intents[intent]
                : this.transferTitle(m.currencyOut, m.currencyIn));
      return {
        heading,
        wrap: !!investment,
        subtitle: (investment && m.description ? m.description + ' · ' : '') + route + rate,
        icon: intent ? INTENT_ICONS[intent].icon : 'arrow-left-right',
        tone: intent ? INTENT_ICONS[intent].tone : 'transfer',
        pending: false,
        lines: incoming
          ? [{ sign: '+', amount: m.amountIn, currency: m.currencyIn, positive: true }]
          : [
              { sign: '-', amount: m.amountOut, currency: m.currencyOut, positive: false },
              ...(cross
                ? [
                    {
                      sign: '+' as const,
                      amount: m.amountIn,
                      currency: m.currencyIn,
                      positive: true,
                    },
                  ]
                : []),
            ],
      };
    }
    const pending = m.status === 'PENDING';
    const [, month, day] = m.date.split('-');
    // A scheduled one says so in its subtitle, so the title keeps its room (MOV-08).
    const scheduledLabel =
      pending && m.origin === 'SCHEDULED' ? this.texts.scheduled(day + '/' + month) : null;
    if (m.type === 'ADJUSTMENT' || m.type === 'YIELD') {
      const negative = m.amount.startsWith('-');
      const yields = m.type === 'YIELD';
      return {
        heading: m.description || (yields ? this.texts.yield : this.texts.adjustment),
        subtitle: pocketPlace(m.pocket),
        icon: yields ? 'trending-up' : 'scale',
        tone: yields ? 'savings' : 'muted',
        pending,
        lines: [
          {
            sign: negative ? '-' : '+',
            amount: negative ? m.amount.slice(1) : m.amount,
            currency: m.currency,
            positive: !negative,
          },
        ],
      };
    }
    const income = m.type === 'INCOME';
    const category = m.category;
    return {
      heading: m.description || category?.name || this.texts.noCategory,
      subtitle: [scheduledLabel, m.description ? category?.name : null, pocketPlace(m.pocket)]
        .filter(Boolean)
        .join(' · '),
      icon: category?.icon ?? 'receipt',
      tone: pending ? 'pending' : income ? 'brand' : (category?.color ?? 'expense'),
      pending,
      badge: scheduledLabel ? null : undefined,
      lines: [
        {
          sign: income ? '+' : '-',
          amount: m.amount,
          currency: m.currency,
          positive: income && !pending,
        },
      ],
    };
  });

  protected readonly subtitle = computed(() => {
    const m = this.movement();
    // Entered by the Telegram bot (ADR 0026): a small mark at the end.
    const channel = 'channel' in m ? m.channel : null;
    // Or by Mercado Pago (MPG-02): created by it, or a transfer it created (reserves, conversions).
    const fromFeed =
      channel === 'MERCADO_PAGO' || ('external' in m && m.external?.status === 'APPLIED');
    const via =
      channel === 'TELEGRAM'
        ? ` · ${this.texts.viaTelegram}`
        : channel === 'AGENT'
          ? ` · ${this.texts.viaAgent}`
          : fromFeed
          ? ` · ${this.texts.viaMercadoPago}`
          : '';
    // An account already called "Mercado Pago" says it once.
    const base = this.view().subtitle;
    const subtitle = via && base.includes(via.slice(3)) ? base : base + via;
    if (!this.dated()) return subtitle;
    const day = formatShortDay(parseLocalDate(this.movement().date), this.today.date());
    return subtitle ? `${subtitle} · ${day}` : day;
  });

  /** "Compra de dólares", "Venta de euros"; between two other currencies, "Cambio de moneda". */
  private transferTitle(out: Currency, into: Currency): string {
    if (out === 'ARS' && into !== 'ARS') return this.texts.buy(PL_CURRENCY_NAMES[into]);
    if (into === 'ARS' && out !== 'ARS') return this.texts.sell(PL_CURRENCY_NAMES[out]);
    if (out !== into) return this.texts.exchange;
    return this.texts.transfer;
  }
}
