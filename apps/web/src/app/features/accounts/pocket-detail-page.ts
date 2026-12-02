import { httpResource } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { LucideChevronLeft } from '@lucide/angular';
import type { InvestmentPocket, Movement, Pocket } from '@platin/contracts';
import { Money } from '@platin/domain';
import {
  formatPeriod,
  formatPeriodShort,
  PlChartPoint,
  moneyText,
  PL_POCKET_ICONS,
  PL_TONE_CLASSES,
  HideAmounts,
  PlBottomSheet,
  PlButton,
  PlEmptyState,
  PlErrorState,
  PlMoney,
  PlSkeleton,
  pocketLabel,
} from '@platin/web-ui';
import { LucideDynamicIcon } from '@lucide/angular';
import { API } from '../../core/api';
import { AuthService } from '../../core/auth/auth.service';
import { RefreshBus, reloadOn } from '../../core/data/refresh-bus';
import { errorMessage } from '../../core/errors';
import { Today } from '../../core/today';
import { InvestmentCard } from '../investments/investment-card';
import { INVESTMENTS_TEXTS } from '../investments/investments.texts';
import { ValuationHistory } from '../investments/valuation-history';
import { PlanGate } from '../plans/plan-gate';
import type { PlanGateKey } from '../plans/plan.store';
import { MovementGroups } from '../transactions/movement-groups';
import { MovementSheet } from '../transactions/movement-sheet';
import { MovementsList } from '../transactions/movements-list';
import { AccountsStore } from './accounts.store';
import { ACCOUNTS_TEXTS } from './accounts.texts';
import { AdjustBalanceSheet } from './adjust-balance-sheet';
import { AdjustChoiceSheet } from './adjust-choice-sheet';
import { MoveSheet, MoveSheetData } from './move-sheet';
import { monthEndBalances } from './pocket-balance-history';
import { PocketFormData, PocketFormSheet } from './pocket-form-sheet';

/**
 * CTA-04/05/06/07: an account balance or a reserve, with its balance, evolution and movements.
 * A reserve has "Ajustar saldo" (money in from an account, or an adjustment) and "Retirar"; no
 * Apartar, Invertir or Rescatar (iteration 6). An account balance only adjusts.
 */
@Component({
  selector: 'pl-pocket-detail-page',
  imports: [
    PlChartPoint,
    RouterLink,
    PlButton,
    PlMoney,
    PlEmptyState,
    PlSkeleton,
    PlErrorState,
    MovementGroups,
    ValuationHistory,
    InvestmentCard,
    LucideChevronLeft,
    LucideDynamicIcon,
    PlanGate,
  ],
  providers: [MovementsList],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-4' },
  template: `
    @if (resource.error() && !resource.hasValue()) {
      <pl-error-state (retry)="resource.reload()" />
    } @else if (pocket(); as pocket) {
      <a
        [routerLink]="['/app/cuentas', pocket.accountId]"
        class="flex min-h-11 items-center gap-1 self-start text-[15px] text-muted"
      >
        <svg lucideChevronLeft [size]="20"></svg>{{ t.back(pocket.accountName) }}
      </a>
      <section class="flex flex-col gap-4 rounded-card bg-surface p-5">
        <div class="flex items-center gap-3">
          <span
            class="flex size-12 shrink-0 items-center justify-center rounded-2xl"
            [class]="toneClass()"
            aria-hidden="true"
          >
            <svg [lucideIcon]="icons[pocket.kind].icon" [size]="22"></svg>
          </span>
          <div class="flex min-w-0 flex-col">
            <h1 class="truncate text-2xl font-bold">{{ title() }}</h1>
            <span class="text-sm text-muted">
              @if (isBalance()) {
                {{ texts.balanceName(pocket.currency) }}
              } @else {
                {{ pocket.accountName }} ·
                {{
                  pocket.instrument
                    ? texts.instruments[pocket.instrument]
                    : texts.pocketKinds[pocket.kind]
                }}
                · {{ pocket.currency }}
              }
            </span>
          </div>
        </div>
        <div class="flex flex-col">
          <span class="text-sm text-muted">{{ t.balance }}</span>
          <pl-money
            class="text-4xl font-semibold tracking-tight"
            [amount]="pocket.balance"
            [currency]="pocket.currency"
          />
        </div>
        @if (!pocket.archived) {
          <div class="flex flex-wrap gap-2">
            @if (automatic()) {
              <!-- INV-16: its value is calculated; money goes in with its units. -->
              <button plButton type="button" (click)="investMore()">{{ inv.invest.more }}</button>
            } @else {
              <button plButton type="button" (click)="adjust()">{{ t.adjust }}</button>
            }
            @if (fixedIncome()) {
              <button plButton="secondary" type="button" (click)="payout()">
                {{ inv.payout.action }}
              </button>
            }
            @if (!isBalance()) {
              <button plButton="secondary" type="button" (click)="withdraw()">
                {{ t.withdraw }}
              </button>
            }
            <button plButton="secondary" type="button" (click)="edit()">{{ t.edit }}</button>
          </div>
        }
      </section>

      @if (history().length > 1) {
        <section class="flex flex-col gap-3 rounded-tile bg-surface p-4">
          <h2 class="text-[17px] font-semibold">{{ t.evolution }}</h2>
          <div class="flex h-32 items-end gap-2" role="group" [attr.aria-label]="historyLabel()">
            @for (bar of history(); track bar.period; let last = $last) {
              <div
                class="flex h-full flex-1 flex-col items-center justify-end gap-1 rounded-xl"
                [plChartPoint]="bar.name"
                [amount]="bar.balance.toString()"
                [currency]="bar.balance.currency"
              >
                <div
                  class="w-full rounded-xl"
                  [class]="last ? 'bg-brand' : 'bg-brand-soft'"
                  [style.height.px]="bar.height"
                ></div>
                <span class="text-xs text-muted">{{ bar.label }}</span>
              </div>
            }
          </div>
        </section>
      }

      @if (pocket.kind === 'INVESTMENT') {
        <pl-investment-card [pocketId]="pocket.id" [archived]="pocket.archived" />
        <pl-valuation-history
          [pocketId]="pocket.id"
          [currency]="pocket.currency"
          [automatic]="automatic()"
        />
      }

      <h2 class="text-lg font-bold">{{ t.movements }}</h2>
      @if (list.loaded() && list.items().length === 0) {
        <pl-empty-state icon="receipt" [heading]="t.empty" />
      } @else {
        <pl-movement-groups
          [movements]="list.items()"
          [baseCurrency]="base()"
          [pocketId]="pocket.id"
          (selected)="open($event)"
        />
        @if (list.hasMore()) {
          <button plButton="secondary" type="button" class="self-center" (click)="list.loadMore()">
            {{ t.loadMore }}
          </button>
        }
      }

      @if (!isBalance()) {
        <section class="flex flex-col gap-2">
          @if (archiveError()) {
            <p class="rounded-2xl bg-expense-soft px-4 py-3 text-sm" role="alert">
              {{ archiveError() }}
            </p>
          }
          @if (confirming() === 'archive') {
            <div class="flex flex-col gap-3 rounded-2xl bg-pending-soft px-4 py-3" role="alert">
              <p class="text-sm">
                {{ t.archiveWithBalance }}
                <pl-money [amount]="pocket.balance" [currency]="pocket.currency" />.
                {{ t.archiveWithBalanceBody }}
              </p>
              <div class="flex gap-2">
                <button
                  plButton
                  type="button"
                  class="flex-1"
                  [disabled]="archiving()"
                  (click)="toggleArchive(pocket, true)"
                >
                  {{ t.archiveAnyway }}
                </button>
                <button
                  plButton="secondary"
                  type="button"
                  class="flex-1"
                  (click)="confirming.set(null)"
                >
                  {{ t.cancel }}
                </button>
              </div>
            </div>
          } @else if (confirming() === 'remove') {
            <div class="flex flex-col gap-3 rounded-2xl bg-expense-soft px-4 py-3" role="alert">
              <p class="text-sm">{{ t.removeConfirm }}</p>
              <div class="flex gap-2">
                <button
                  plButton="danger"
                  type="button"
                  class="flex-1"
                  [disabled]="archiving()"
                  (click)="remove(pocket)"
                >
                  {{ t.removeYes }}
                </button>
                <button
                  plButton="secondary"
                  type="button"
                  class="flex-1"
                  (click)="confirming.set(null)"
                >
                  {{ t.cancel }}
                </button>
              </div>
            </div>
          } @else {
            <button
              plButton="ghost"
              type="button"
              class="self-center"
              [disabled]="archiving()"
              [plPlanGate]="restoreGate(pocket)"
              (click)="toggleArchive(pocket)"
            >
              {{ pocket.archived ? t.unarchive : t.archive }}
            </button>
            @if (!pocket.archived) {
              <p class="text-center text-xs text-muted">
                {{ pocket.kind === 'INVESTMENT' ? t.investmentArchiveHint : t.archiveHint }}
              </p>
            }
            @if (pocket.kind === 'INVESTMENT') {
              <button
                plButton="ghost"
                type="button"
                class="self-center"
                [disabled]="archiving()"
                (click)="confirming.set('remove')"
              >
                {{ t.remove }}
              </button>
            }
          }
        </section>
      }
    } @else {
      <pl-skeleton [heights]="[180, 140, 72, 72]" />
    }
  `,
})
export class PocketDetailPage {
  readonly id = input.required<string>();

  protected readonly texts = ACCOUNTS_TEXTS;
  protected readonly t = ACCOUNTS_TEXTS.pocket;
  protected readonly inv = INVESTMENTS_TEXTS;
  protected readonly icons = PL_POCKET_ICONS;
  protected readonly list = inject(MovementsList);
  private readonly store = inject(AccountsStore);
  private readonly auth = inject(AuthService);
  private readonly sheet = inject(PlBottomSheet);
  private readonly bus = inject(RefreshBus);
  private readonly today = inject(Today);
  private readonly hideAmounts = inject(HideAmounts);
  private readonly router = inject(Router);

  /** By id, so an archived pocket opens too. */
  protected readonly resource = httpResource<Pocket>(() => `${API}/pockets/${this.id()}`);
  protected readonly pocket = computed(() => this.resource.value());
  protected readonly base = computed(() => this.auth.user()?.baseCurrency ?? 'ARS');
  /** An investment's pricing: linked ones and term deposits are valued by themselves. */
  private readonly investment = httpResource<InvestmentPocket>(() =>
    this.pocket()?.kind === 'INVESTMENT' ? `${API}/pockets/${this.id()}/investment` : undefined,
  );
  protected readonly automatic = computed(() => {
    const mode = this.investment.value()?.pricing.mode;
    return !!mode && mode !== 'MANUAL';
  });
  /** INV-14: a linked bond or ON collects coupons and amortizations. */
  protected readonly fixedIncome = computed(() => {
    const type = this.investment.value()?.pricing.listing?.type;
    return type === 'BOND' || type === 'CORPORATE_BOND';
  });
  /** The account balance is archived only with its account (ACCOUNT_BALANCE_LOCKED). */
  protected readonly isBalance = computed(() => this.pocket()?.kind === 'AVAILABLE');
  protected readonly title = computed(() => {
    const pocket = this.pocket();
    return pocket ? pocketLabel(pocket, 'pocket') : '';
  });
  protected readonly toneClass = computed(() => {
    const pocket = this.pocket();
    return PL_TONE_CLASSES[pocket ? PL_POCKET_ICONS[pocket.kind].tone : 'muted'];
  });
  protected readonly archiving = signal(false);
  protected readonly archiveError = signal<string | null>(null);
  /** Issue #26: archiving an investment with a balance, or deleting it, asks first. */
  protected readonly confirming = signal<'archive' | 'remove' | null>(null);

  /** Last six month-end balances as bars (negative balances draw as empty). */
  protected readonly history = computed(() => {
    const pocket = this.pocket();
    if (!pocket || !this.list.loaded()) return [];
    const rows = monthEndBalances(
      pocket.id,
      Money.of(pocket.balance, pocket.currency),
      this.list.items(),
      this.today.period(),
      6,
      !this.list.hasMore(),
    );
    // Numbers only to scale the bars; amounts stay in Money.
    const max = Math.max(...rows.map((r) => Number(r.balance.toString())), 1);
    return rows.map((r) => ({
      period: r.period,
      balance: r.balance,
      label: formatPeriodShort(r.period).slice(0, 3),
      name: formatPeriod(r.period),
      height: Math.max(4, (Math.max(0, Number(r.balance.toString())) / max) * 96),
    }));
  });
  protected readonly historyLabel = computed(() =>
    this.t.evolutionLabel(
      this.history()
        .map(
          (bar) =>
            `${formatPeriodShort(bar.period)} ${moneyText(bar.balance.toString(), bar.balance.currency, this.hideAmounts.hidden())}`,
        )
        .join(', '),
    ),
  );

  constructor() {
    effect(() => void this.list.load({ pocketId: this.id() }));
    reloadOn(this.bus, ['accounts'], () => {
      this.resource.reload();
      this.investment.reload();
    });
  }

  /** INV-09 / INV-16: money in with its units. */
  protected investMore(): void {
    const pocket = this.pocket();
    if (pocket) {
      this.sheet.open(MoveSheet, {
        data: { reserve: pocket, direction: 'IN' } satisfies MoveSheetData,
        ariaLabel: this.texts.move.titles.IN(pocket.name),
      });
    }
  }

  /** INV-14: "Cobro de renta o amortización". */
  protected payout(): void {
    const pocket = this.pocket();
    if (pocket) {
      this.sheet.open(MoveSheet, {
        data: { reserve: pocket, direction: 'OUT', payout: true } satisfies MoveSheetData,
        ariaLabel: this.inv.payout.title(pocket.name),
      });
    }
  }

  /** Restoring a pocket makes it count again (PLN-05); an investment one needs the feature. */
  protected restoreGate(pocket: Pocket): PlanGateKey[] {
    if (!pocket.archived) return [];
    return pocket.kind === 'INVESTMENT' ? ['pockets', 'investments'] : ['pockets'];
  }

  /** CTA-05: back to the balance of an account (its own by default). */
  protected withdraw(): void {
    const pocket = this.pocket();
    if (pocket) {
      this.sheet.open(MoveSheet, {
        data: { reserve: pocket, direction: 'OUT' } satisfies MoveSheetData,
        ariaLabel: this.texts.move.titles.OUT(pocket.name),
      });
    }
  }

  /** CTA-06: a reserve chooses between money in and an adjustment; a balance only adjusts. */
  protected adjust(): void {
    const pocket = this.pocket();
    if (!pocket) return;
    if (pocket.kind === 'AVAILABLE') {
      this.sheet.open(AdjustBalanceSheet, {
        data: pocket,
        ariaLabel: this.texts.adjust.kinds.AVAILABLE.title,
      });
    } else {
      this.sheet.open(AdjustChoiceSheet, {
        data: pocket,
        ariaLabel: this.texts.adjustChoice.title,
      });
    }
  }

  protected edit(): void {
    const pocket = this.pocket();
    if (pocket) {
      this.sheet.open(PocketFormSheet, {
        data: { accountId: pocket.accountId, pocket } satisfies PocketFormData,
        ariaLabel: this.isBalance()
          ? this.texts.pocketForm.editBalanceTitle
          : this.texts.pocketForm.editTitle,
      });
    }
  }

  protected async toggleArchive(pocket: Pocket, confirmed = false): Promise<void> {
    const withBalance = !Money.of(pocket.balance, pocket.currency).isZero();
    if (!pocket.archived && pocket.kind === 'INVESTMENT' && withBalance && !confirmed) {
      this.confirming.set('archive');
      return;
    }
    this.archiving.set(true);
    this.archiveError.set(null);
    try {
      await this.store.updatePocket(pocket.id, { archived: !pocket.archived });
      this.confirming.set(null);
    } catch (error) {
      this.archiveError.set(errorMessage(error));
    } finally {
      this.archiving.set(false);
    }
  }

  /** Issue #26: after deleting it, back to its account. */
  protected async remove(pocket: Pocket): Promise<void> {
    this.archiving.set(true);
    this.archiveError.set(null);
    try {
      await this.store.removePocket(pocket.id);
      await this.router.navigate(['/app/cuentas', pocket.accountId], { replaceUrl: true });
    } catch (error) {
      this.archiveError.set(errorMessage(error));
      this.confirming.set(null);
    } finally {
      this.archiving.set(false);
    }
  }

  protected open(movement: Movement): void {
    this.sheet.open(MovementSheet, { data: movement, ariaLabel: this.t.movements });
  }
}
