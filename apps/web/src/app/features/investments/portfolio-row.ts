import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { InvestmentPocket, Investments } from '@platin/contracts';
import { PL_POCKET_ICONS, PlListItem, PlMoney } from '@platin/web-ui';
import { formatRate } from './investment-format';
import { valueByCurrency } from './portfolio-format';
import { PORTFOLIO_TEXTS } from './portfolio.texts';

type AccountShare = Investments['base']['byAccount'][number];

/**
 * INV-17: the single "Cartera" row of an account detail, in place of its investment reserves:
 * the value in each currency, how many positions and the yield. Opens the account's portfolio.
 */
@Component({
  selector: 'pl-portfolio-row',
  imports: [RouterLink, PlListItem, PlMoney],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <a
      [routerLink]="['/app/cuentas', accountId(), 'cartera']"
      class="block rounded-xl"
      [attr.aria-label]="t.open(accountName())"
    >
      <pl-list-item [heading]="t.row" [subtitle]="subtitle()" [icon]="icon.icon" [tone]="icon.tone">
        <span class="flex flex-col items-end">
          @for (line of values(); track line.currency) {
            <pl-money
              class="text-[17px]"
              [amount]="line.toString()"
              [currency]="line.currency"
              [decimals]="false"
            />
          }
        </span>
      </pl-list-item>
    </a>
  `,
})
export class PortfolioRow {
  readonly accountId = input.required<string>();
  readonly accountName = input.required<string>();
  readonly pockets = input.required<readonly InvestmentPocket[]>();
  readonly share = input<AccountShare | null>(null);

  protected readonly t = PORTFOLIO_TEXTS;
  protected readonly icon = PL_POCKET_ICONS.INVESTMENT;
  protected readonly values = computed(() => valueByCurrency(this.pockets()));
  /** "4 posiciones · +5,6 %". */
  protected readonly subtitle = computed(() => {
    const rate = this.share()?.yieldRate;
    const count = this.t.positions(this.pockets().length);
    return rate ? `${count} · ${formatRate(rate)}` : count;
  });
}
