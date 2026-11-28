import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import type { AgentProposal, HoldingsReview as Review, ProposalItem } from '@platin/contracts';
import { PlMoney } from '@platin/web-ui';
import { AGENT_TEXTS } from './agent.texts';

const BADGE: Record<string, string> = {
  NEW: 'bg-brand-soft text-brand-strong',
  ADJUST: 'bg-pending-soft text-pending-ink',
  SAME: 'bg-field text-muted',
  UNRECOGNIZED: 'bg-field text-muted',
  REVIEW: 'bg-pending-soft text-pending-ink',
};

/**
 * IMP-07: each instrument of the broker's file and what platin proposes: a new investment, a
 * quantity correction, nothing, or by hand when it is not in the catalog (IMP-08).
 */
@Component({
  selector: 'pl-holdings-review',
  imports: [PlMoney],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-2' },
  template: `
    @let r = review();
    <h3 class="text-sm font-bold">{{ t.title(r.fileName) }}</h3>
    <p class="text-xs text-muted">
      {{ r.mapping === 'SAVED' ? t.savedMapping : t.newMapping }}
      @if (r.accountName) {
        · {{ t.account(r.accountName) }}
      }
      @if (r.skipped) {
        · {{ t.skipped(r.skipped) }}
      }
    </p>
    <ul class="flex flex-col divide-y divide-line-soft rounded-xl border border-line-soft">
      @for (row of r.rows; track $index) {
        @let item = itemOf(row.itemId);
        <li class="flex items-start gap-2.5 px-3 py-2">
          @if (item && editable(item)) {
            <input
              type="checkbox"
              class="mt-0.5 size-5 shrink-0 accent-brand"
              [checked]="item.checked"
              [disabled]="busy()"
              [attr.aria-label]="t.include(row.ticker ?? row.description ?? '')"
              (change)="toggled.emit({ item, checked: checked($event) })"
            />
          }
          <div class="flex min-w-0 flex-1 flex-col">
            <span class="flex items-baseline justify-between gap-2">
              <span class="truncate text-sm font-semibold">{{ row.ticker ?? row.description }}</span>
              @if (row.value; as value) {
                <pl-money class="text-sm whitespace-nowrap" [amount]="value.amount" [currency]="value.currency" />
              }
            </span>
            <span class="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
              <span class="font-amount tabular-nums">{{ t.quantity(row.quantity) }}</span>
              @if (row.current !== null && row.status === 'ADJUST') {
                <span class="font-amount tabular-nums">{{ t.current(row.current) }}</span>
              }
              <span class="rounded-full px-2 py-0.5 font-semibold" [class]="badge(row.status)">
                {{ t.status[row.status] }}
              </span>
              @if (row.instrument) {
                <span class="truncate">{{ row.instrument }}</span>
              }
              @if (row.reason) {
                <span>{{ t.reasons[row.reason] ?? '' }}</span>
              }
            </span>
          </div>
        </li>
      }
    </ul>
    @if (proposal().status === 'OPEN') {
      <button
        type="button"
        class="min-h-11 self-start text-sm font-semibold text-brand-strong underline-offset-2 hover:underline"
        [disabled]="busy()"
        (click)="remap.emit()"
      >
        {{ t.wrongColumns }}
      </button>
    }
  `,
})
export class HoldingsReview {
  readonly review = input.required<Review>();
  readonly proposal = input.required<AgentProposal>();
  readonly busy = input(false);
  readonly toggled = output<{ item: ProposalItem; checked: boolean }>();
  /** "Las columnas están mal": the agent maps the file again. */
  readonly remap = output<void>();

  protected readonly t = AGENT_TEXTS.holdings;
  private readonly items = computed(
    () => new Map(this.proposal().items.map((item) => [item.id, item])),
  );

  protected itemOf(id: string | null): ProposalItem | null {
    return id ? (this.items().get(id) ?? null) : null;
  }

  protected editable(item: ProposalItem): boolean {
    return this.proposal().status === 'OPEN' && item.status === 'PENDING';
  }

  protected badge(status: string): string {
    return BADGE[status] ?? '';
  }

  protected checked(event: Event): boolean {
    return (event.target as HTMLInputElement).checked;
  }
}
