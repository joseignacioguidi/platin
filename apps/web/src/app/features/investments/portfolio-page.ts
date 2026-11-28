import { httpResource } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, effect, inject, input } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { RouterLink } from '@angular/router';
import { LucideChevronLeft, LucideChevronRight } from '@lucide/angular';
import type { InvestmentHistory, InvestmentPocket, Investments } from '@platin/contracts';
import { parseLocalDate, parsePeriod, toDecimal } from '@platin/domain';
import {
  formatDate,
  formatPeriod,
  formatPeriodShort,
  HideAmounts,
  moneyText,
  PL_CURRENCY_NAMES,
  PlBottomSheet,
  PlButton,
  PlDonut,
  PlEmptyState,
  PlErrorState,
  PlLineChart,
  PlLinePoint,
  PlMoney,
  PlSkeleton,
} from '@platin/web-ui';
import { API } from '../../core/api';
import { RefreshBus, reloadOn } from '../../core/data/refresh-bus';
import { ACCOUNTS_TEXTS } from '../accounts/accounts.texts';
import { AccountsStore } from '../accounts/accounts.store';
import { PocketFormData, PocketFormSheet } from '../accounts/pocket-form-sheet';
import { PlanGate } from '../plans/plan-gate';
import { formatRate, INSTRUMENT_TONES, TONE_BG, unitsTimesPrice } from './investment-format';
import { INVESTMENTS_TEXTS } from './investments.texts';
import { byValue, compositionOf, formatWeight } from './portfolio-format';
import { PORTFOLIO_TEXTS } from './portfolio.texts';

/**
 * INV-17: the portfolio of one account (/app/cuentas/:id/cartera) or of all of them
 * (/app/ahorros/inversiones/cartera): value and yield, composition by type, currencies, evolution,
 * accounts (only in the total one) and the positions with their weight.
 */
@Component({
  selector: 'pl-portfolio-page',
  imports: [
    RouterLink,
    PlButton,
    PlMoney,
    PlDonut,
    PlLineChart,
    PlEmptyState,
    PlErrorState,
    PlSkeleton,
    PlanGate,
    LucideChevronLeft,
    LucideChevronRight,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-4' },
  template: `
    <a
      [routerLink]="back().link"
      class="flex min-h-11 items-center gap-1 self-start text-[15px] text-muted"
    >
      <svg lucideChevronLeft [size]="20" aria-hidden="true"></svg>{{ back().label }}
    </a>
    @if (overview.error() && !overview.hasValue()) {
      <pl-error-state (retry)="overview.reload()" />
    } @else if (data(); as d) {
      <section class="flex flex-col gap-2 rounded-card bg-surface p-5" [attr.aria-label]="t.value">
        <h1 class="text-2xl font-bold">{{ heading() }}</h1>
        <pl-money
          class="text-4xl font-semibold tracking-tight"
          [amount]="d.base.value"
          [currency]="d.base.currency"
          [decimals]="false"
        />
        <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span
            class="font-amount rounded-xl px-3 py-1.5 text-[15px] font-semibold"
            [class]="positive() ? 'bg-brand-soft text-brand-strong' : 'bg-expense-soft text-ink'"
          >
            {{ positive() ? '+' : '−' }}
            <pl-money
              [amount]="absYield()"
              [currency]="d.base.currency"
              [decimals]="false"
              sign="never"
            />
            @if (d.base.yieldRate) {
              · {{ rate(d.base.yieldRate) }}
            }
          </span>
          <span class="text-[15px] text-muted">{{ overText() }}</span>
        </div>
        @if (d.base.unvalued.length > 0) {
          <p class="rounded-2xl bg-pending-soft px-4 py-3 text-sm text-pending-ink" role="status">
            {{ t.unvalued(d.base.unvalued.join(', ')) }}
          </p>
        }
      </section>

      @if (positions().length === 0) {
        <pl-empty-state icon="trending-up" [heading]="t.empty" />
      } @else {
        <div class="flex flex-col gap-4 lg:grid lg:grid-cols-2 lg:items-start lg:gap-5">
          <section class="flex flex-col gap-4 rounded-card bg-surface p-5">
            <h2 class="text-[17px] font-semibold">{{ t.composition }}</h2>
            <pl-donut
              [segments]="composition()"
              [currency]="d.base.currency"
              [centerLabel]="t.compositionTotal"
            />
          </section>
          <div class="flex flex-col gap-4">
            <section class="flex flex-col gap-3 rounded-card bg-surface p-5">
              <h2 class="text-[17px] font-semibold">{{ t.byCurrency }}</h2>
              <ul class="flex flex-col gap-3">
                @for (line of d.base.byCurrency; track line.currency) {
                  <li class="flex flex-col gap-1.5">
                    <div class="flex items-baseline justify-between gap-3 text-[15px]">
                      <!-- The amount in its own currency goes under its name (fits in 360 px). -->
                      <span class="flex min-w-0 flex-col">
                        <span>{{ currencyNames[line.currency] }}</span>
                        @if (ownTotal(line.currency); as own) {
                          @if (line.currency !== d.base.currency) {
                            <pl-money
                              class="text-sm text-muted"
                              [amount]="own"
                              [currency]="line.currency"
                              [decimals]="false"
                            />
                          }
                        }
                      </span>
                      <span class="flex items-baseline gap-3">
                        <pl-money
                          [amount]="line.value"
                          [currency]="d.base.currency"
                          [decimals]="false"
                        />
                        <span class="font-amount w-16 text-right text-muted">{{
                          weight(line.weight)
                        }}</span>
                      </span>
                    </div>
                    <div class="h-1.5 rounded-full bg-field" aria-hidden="true">
                      <div
                        class="h-full rounded-full bg-brand"
                        [style.width.%]="percent(line.weight)"
                      ></div>
                    </div>
                  </li>
                }
              </ul>
            </section>
            @if (!accountId()) {
              <section class="flex flex-col gap-2 rounded-card bg-surface p-5">
                <h2 class="text-[17px] font-semibold">{{ t.byAccount }}</h2>
                <ul class="flex flex-col">
                  @for (line of d.base.byAccount; track line.accountId) {
                    <li>
                      <a
                        [routerLink]="['/app/cuentas', line.accountId, 'cartera']"
                        class="flex min-h-14 flex-col justify-center gap-1.5 rounded-xl py-2"
                        [attr.aria-label]="t.open(line.name)"
                      >
                        <span class="flex items-baseline justify-between gap-3 text-[15px]">
                          <span class="truncate">{{ line.name }}</span>
                          <span class="flex items-baseline gap-3">
                            <pl-money
                              [amount]="line.value"
                              [currency]="d.base.currency"
                              [decimals]="false"
                            />
                            <span class="font-amount w-16 text-right text-muted">{{
                              weight(line.weight)
                            }}</span>
                            <svg
                              lucideChevronRight
                              [size]="16"
                              class="self-center text-muted"
                              aria-hidden="true"
                            ></svg>
                          </span>
                        </span>
                        <span class="h-1.5 rounded-full bg-field" aria-hidden="true">
                          <span
                            class="block h-full rounded-full bg-transfer"
                            [style.width.%]="percent(line.weight)"
                          ></span>
                        </span>
                      </a>
                    </li>
                  }
                </ul>
              </section>
            }
          </div>
        </div>

        <section class="flex flex-col gap-3 rounded-card bg-surface p-5">
          <div class="flex flex-wrap items-baseline justify-between gap-2">
            <h2 class="text-[17px] font-semibold">{{ t.evolution }}</h2>
            <span class="flex items-center gap-4 text-sm text-muted">
              <span class="flex items-center gap-1.5"
                ><span class="h-0.5 w-4 rounded-full bg-brand" aria-hidden="true"></span
                >{{ t.evolutionValue }}</span
              >
              <span class="flex items-center gap-1.5"
                ><span class="w-4 border-t-2 border-dashed border-muted" aria-hidden="true"></span
                >{{ t.evolutionInvested }}</span
              >
            </span>
          </div>
          @if (history().length > 1) {
            <pl-line-chart
              [points]="history()"
              [currency]="d.base.currency"
              [label]="t.evolutionLabel"
              [valueLabel]="t.evolutionValue"
              [secondaryLabel]="t.evolutionInvested"
            />
            <p class="text-sm text-muted">{{ t.evolutionHint }}</p>
          } @else if (historyResource.isLoading()) {
            <pl-skeleton [heights]="[128]" />
          } @else {
            <p class="text-sm text-muted">{{ t.evolutionEmpty }}</p>
          }
        </section>

        <section class="flex flex-col gap-2">
          <h2 class="text-lg font-bold">{{ t.positionsTitle }}</h2>
          <ul class="rounded-tile bg-surface px-4">
            @for (pocket of positions(); track pocket.id) {
              <li class="border-b border-line-soft last:border-b-0">
                <a
                  [routerLink]="['/app/reservas', pocket.id]"
                  class="flex min-h-[76px] flex-col justify-center gap-2 rounded-xl py-3"
                  [attr.aria-label]="inv.openPocket(pocket.name)"
                >
                  <span class="flex items-center gap-3">
                    <span
                      class="h-10 w-1.5 shrink-0 rounded-full"
                      [class]="toneBg[tone(pocket)]"
                      aria-hidden="true"
                    ></span>
                    <span class="flex min-w-0 flex-1 flex-col">
                      <span class="truncate text-[17px] font-semibold">{{ pocket.name }}</span>
                      <span class="truncate text-sm text-muted">{{ subtitle(pocket) }}</span>
                    </span>
                    <span class="flex shrink-0 flex-col items-end">
                      <pl-money
                        class="text-[17px]"
                        [amount]="pocket.pricing.marketValue"
                        [currency]="pocket.currency"
                        [decimals]="false"
                      />
                      @if (pocket.pricing.liveYieldRate; as liveRate) {
                        <span
                          class="font-amount text-sm"
                          [class.text-brand-strong]="!liveRate.startsWith('-')"
                          >{{ rate(liveRate) }}</span
                        >
                      }
                    </span>
                  </span>
                  <span class="flex items-center gap-3 pl-[18px]">
                    <span class="h-1.5 flex-1 rounded-full bg-field" aria-hidden="true">
                      <span
                        class="block h-full rounded-full"
                        [class]="toneBg[tone(pocket)]"
                        [style.width.%]="percent(pocket.weight)"
                      ></span>
                    </span>
                    <span class="font-amount shrink-0 text-xs text-muted">{{
                      t.weight(weight(pocket.weight))
                    }}</span>
                  </span>
                </a>
              </li>
            }
          </ul>
        </section>
      }
      <button
        plButton="secondary"
        type="button"
        class="self-start"
        [plPlanGate]="pocketGate"
        (click)="newInvestment()"
      >
        {{ t.newInvestment }}
      </button>
    } @else {
      <pl-skeleton [heights]="[160, 260, 180, 72, 72]" />
    }
  `,
})
export class PortfolioPage {
  /** The account (from /app/cuentas/:id/cartera); without it, every account. */
  readonly id = input<string | undefined>(undefined);

  protected readonly t = PORTFOLIO_TEXTS;
  protected readonly inv = INVESTMENTS_TEXTS;
  protected readonly toneBg = TONE_BG;
  protected readonly currencyNames = PL_CURRENCY_NAMES;
  protected readonly pocketGate = ['investments', 'pockets'] as const;
  private readonly accounts = inject(AccountsStore);
  private readonly hideAmounts = inject(HideAmounts);
  private readonly sheet = inject(PlBottomSheet);
  private readonly title = inject(Title);
  private readonly bus = inject(RefreshBus);

  protected readonly accountId = computed(() => this.id() ?? null);
  private readonly params = computed(() => {
    const accountId = this.accountId();
    return accountId ? { accountId } : undefined;
  });
  protected readonly overview = httpResource<Investments>(() => ({
    url: `${API}/investments`,
    params: this.params(),
  }));
  protected readonly historyResource = httpResource<InvestmentHistory>(() => ({
    url: `${API}/investments/history`,
    params: { ...(this.params() ?? {}), months: 12 },
  }));
  protected readonly data = computed(() => this.overview.value());

  private readonly accountName = computed(() => {
    const id = this.accountId();
    if (!id) return null;
    return (
      this.accounts.accounts().find((a) => a.id === id)?.name ??
      this.data()?.accounts.find((a) => a.id === id)?.name ??
      null
    );
  });
  protected readonly heading = computed(() => {
    const name = this.accountName();
    return this.accountId() ? (name ? this.t.accountTitle(name) : this.t.title) : this.t.title;
  });
  protected readonly back = computed(() => {
    const id = this.accountId();
    return id
      ? { link: ['/app/cuentas', id], label: this.t.backToAccount(this.accountName() ?? '') }
      : { link: ['/app/ahorros/inversiones'], label: this.t.backToInvestments };
  });

  protected readonly positions = computed(() =>
    byValue((this.data()?.accounts ?? []).flatMap((account) => account.pockets)),
  );
  protected readonly composition = computed(() =>
    compositionOf(this.positions(), this.data()?.base.currency ?? 'ARS'),
  );
  protected readonly positive = computed(() => !this.data()?.base.yield.startsWith('-'));
  protected readonly absYield = computed(() => this.data()?.base.yield.replace('-', '') ?? '0');
  protected readonly overText = computed(() => {
    const d = this.data();
    return d
      ? this.t.over(moneyText(d.base.invested, d.base.currency, this.hideAmounts.hidden()))
      : '';
  });
  protected readonly history = computed<PlLinePoint[]>(() => {
    const points = this.historyResource.value()?.points ?? [];
    return points.map((point, i) => {
      const period = parsePeriod(point.period);
      const last = i === points.length - 1;
      return {
        short: last ? this.t.today.toLowerCase() : formatPeriodShort(period).slice(0, 3),
        name: last ? this.t.today : formatPeriod(period),
        value: point.value,
        secondary: point.invested,
      };
    });
  });

  constructor() {
    reloadOn(this.bus, ['accounts', 'movements'], () => {
      this.overview.reload();
      this.historyResource.reload();
    });
    effect(() => {
      const name = this.accountName();
      this.title.setTitle(
        this.accountId() && name ? this.t.accountPageTitle(name) : this.t.pageTitle,
      );
    });
  }

  /** Only the amounts of a currency other than the base: its own total next to its value. */
  protected ownTotal(currency: string): string | null {
    return this.data()?.totals.find((line) => line.currency === currency)?.value ?? null;
  }

  protected tone(pocket: InvestmentPocket) {
    return INSTRUMENT_TONES[pocket.instrument ?? 'OTHER'];
  }

  protected rate(value: string): string {
    return formatRate(value);
  }

  protected weight(value: string): string {
    return formatWeight(value);
  }

  /** Width of a weight bar (display only). */
  protected percent(value: string): number {
    return toDecimal(value).times(100).toNumber();
  }

  /** "60 CEDEARs × $ 21.420 · Santander" (the account only in the total portfolio). */
  protected subtitle(pocket: InvestmentPocket): string {
    const hidden = this.hideAmounts.hidden();
    const terms = pocket.pricing.termDeposit;
    const main = terms
      ? this.inv.pricing.termDeposit(formatDate(parseLocalDate(terms.endDate)))
      : (unitsTimesPrice(pocket.pricing, pocket.currency, hidden) ??
        ACCOUNTS_TEXTS.instruments[pocket.instrument ?? 'OTHER']);
    return this.accountId() ? main : `${main} · ${pocket.accountName}`;
  }

  /** "+ Nueva inversión": the reserve form with the investment use and the account chosen. */
  protected newInvestment(): void {
    this.sheet.open(PocketFormSheet, {
      data: {
        kind: 'INVESTMENT',
        ...(this.accountId() ? { accountId: this.accountId() as string } : {}),
      } satisfies PocketFormData,
      ariaLabel: this.t.newInvestment,
    });
  }
}
