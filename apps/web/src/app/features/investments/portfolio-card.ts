import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { LucideChevronRight } from '@lucide/angular';
import type { InvestmentPocket, Investments } from '@platin/contracts';
import type { Currency } from '@platin/domain';
import { PlMoney, PlStackedBar } from '@platin/web-ui';
import { formatRate, TONE_BG } from './investment-format';
import { compositionOf, valueByCurrency } from './portfolio-format';
import { PORTFOLIO_TEXTS } from './portfolio.texts';

type AccountShare = Investments['base']['byAccount'][number];

/**
 * INV-17: one account's portfolio in Ahorros e inversiones › Inversiones, in place of the list of
 * positions: its value, yield and composition by type. Opens the account's portfolio.
 */
@Component({
  selector: 'pl-portfolio-card',
  imports: [RouterLink, PlMoney, PlStackedBar, LucideChevronRight],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <section class="flex flex-col gap-3 rounded-card bg-surface p-5">
      <a
        [routerLink]="['/app/cuentas', accountId(), 'cartera']"
        class="flex min-h-11 items-start justify-between gap-3 rounded-xl"
        [attr.aria-label]="t.open(name())"
      >
        <span class="flex min-w-0 flex-col">
          <h2 class="truncate text-[17px] font-semibold">{{ t.card(name()) }}</h2>
          <span class="text-sm text-muted">{{ t.positions(pockets().length) }}</span>
        </span>
        <svg
          lucideChevronRight
          [size]="20"
          class="mt-0.5 shrink-0 text-muted"
          aria-hidden="true"
        ></svg>
      </a>
      <div class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <span class="flex flex-col">
          @for (line of values(); track line.currency) {
            <pl-money
              [class]="$first ? 'text-2xl font-semibold' : 'text-[17px]'"
              [amount]="line.toString()"
              [currency]="line.currency"
              [decimals]="false"
            />
          }
        </span>
        @if (share()?.yieldRate; as rate) {
          <span
            class="font-amount rounded-xl px-2.5 py-1 text-sm font-semibold"
            [class]="
              rate.startsWith('-') ? 'bg-expense-soft text-ink' : 'bg-brand-soft text-brand-strong'
            "
            >{{ formatRate(rate) }}</span
          >
        }
      </div>
      @if (composition().length > 0) {
        <pl-stacked-bar [segments]="composition()" [currency]="base()" />
        <ul class="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          @for (part of composition(); track part.label) {
            <li class="flex items-center gap-1.5">
              <span
                class="size-2 rounded-full"
                [class]="toneBg[part.tone]"
                aria-hidden="true"
              ></span>
              {{ part.label }}
            </li>
          }
        </ul>
      }
    </section>
  `,
})
export class PortfolioCard {
  readonly accountId = input.required<string>();
  readonly name = input.required<string>();
  readonly pockets = input.required<readonly InvestmentPocket[]>();
  readonly share = input<AccountShare | null>(null);
  readonly base = input<Currency>('ARS');

  protected readonly t = PORTFOLIO_TEXTS;
  protected readonly toneBg = TONE_BG;
  protected readonly formatRate = formatRate;
  protected readonly values = computed(() => valueByCurrency(this.pockets()));
  protected readonly composition = computed(() => compositionOf(this.pockets(), this.base()));
}
