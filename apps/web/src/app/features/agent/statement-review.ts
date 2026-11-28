import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import type { AgentProposal, ProposalItem, StatementReview as Review } from '@platin/contracts';
import { parseLocalDate } from '@platin/domain';
import { formatDate, PlCategorySelect, PlMoney } from '@platin/web-ui';
import { CategoriesStore } from '../categories/categories.store';
import { AGENT_TEXTS } from './agent.texts';

const BADGE: Record<string, string> = {
  NEW: 'bg-brand-soft text-brand-strong',
  ALREADY_LOADED: 'bg-field text-muted',
  REVIEW: 'bg-pending-soft text-pending-ink',
  ADJUSTMENT: 'bg-field text-muted',
  PAYMENT: 'bg-field text-muted',
};

/**
 * IMP-02: every line of the statement with what platin found. New ones come checked, "para
 * revisar" unchecked; the rows that create something let you uncheck them and change the category.
 */
@Component({
  selector: 'pl-statement-review',
  imports: [PlMoney, PlCategorySelect],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-2' },
  template: `
    @let r = review();
    <h3 class="text-sm font-bold">{{ t.title(r.cardName, date(r.closingDate)) }}</h3>
    @if (!r.checksum.ok) {
      <div class="rounded-xl bg-pending-soft px-3 py-2 text-sm" role="alert">
        <p>{{ t.checksumBad }}</p>
        @for (entry of r.checksum.byCurrency; track entry.currency) {
          @if (!entry.ok) {
            <p class="text-xs">
              {{ t.checksumLines(entry.currency) }}
              <pl-money [amount]="entry.lines" [currency]="entry.currency" />
              {{ t.checksumBank }}
              <pl-money [amount]="entry.bank" [currency]="entry.currency" />
            </p>
          }
        }
      </div>
    }
    <ul class="flex flex-col divide-y divide-line-soft rounded-xl border border-line-soft">
      @for (line of r.lines; track $index) {
        @let item = itemOf(line.itemId);
        <li class="flex flex-col gap-1.5 px-3 py-2">
          <div class="flex items-start gap-2.5">
            @if (item && editable(item)) {
              <input
                type="checkbox"
                class="mt-0.5 size-5 shrink-0 accent-brand"
                [checked]="item.checked"
                [disabled]="busy() || item.view.missingCategory"
                [attr.aria-label]="t.include(line.description)"
                (change)="toggled.emit({ item, checked: checked($event) })"
              />
            }
            <div class="flex min-w-0 flex-1 flex-col">
              <span class="flex items-baseline justify-between gap-2">
                <span class="truncate text-sm font-semibold">{{ line.description }}</span>
                <pl-money
                  class="text-sm whitespace-nowrap"
                  [amount]="line.credit ? '-' + line.amount.amount : line.amount.amount"
                  [currency]="line.amount.currency"
                />
              </span>
              <span class="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
                @if (line.date) {
                  <span class="font-amount tabular-nums">{{ date(line.date) }}</span>
                }
                @if (line.installment; as installment) {
                  <span>{{ t.installment(installment.number, installment.count) }}</span>
                }
                <span class="rounded-full px-2 py-0.5 font-semibold" [class]="badge(line.status)">
                  {{ t.status[line.status] }}
                </span>
                @if (line.reason) {
                  <span>{{ t.reasons[line.reason] ?? '' }}</span>
                }
                @if (line.matched; as matched) {
                  <span>{{ t.matched(matched.description) }}</span>
                }
              </span>
            </div>
          </div>
          @if (item && editable(item) && item.view.categoryKind; as kind) {
            <pl-category-select
              appearance="chip"
              [kind]="kind"
              [label]="t.category(line.description)"
              [categories]="categories.categories()"
              [recentIds]="categories.recentIds()"
              [value]="item.view.categoryId"
              (valueChange)="categoryChosen($event, item)"
            />
          }
        </li>
      }
    </ul>
  `,
})
export class StatementReview {
  readonly review = input.required<Review>();
  readonly proposal = input.required<AgentProposal>();
  readonly busy = input(false);
  readonly toggled = output<{ item: ProposalItem; checked: boolean }>();
  readonly category = output<{ item: ProposalItem; categoryId: string }>();

  protected readonly t = AGENT_TEXTS.review;
  protected readonly categories = inject(CategoriesStore);
  private readonly items = computed(
    () => new Map(this.proposal().items.map((item) => [item.id, item])),
  );

  protected itemOf(id: string | null): ProposalItem | null {
    return id ? (this.items().get(id) ?? null) : null;
  }

  protected editable(item: ProposalItem): boolean {
    return this.proposal().status === 'OPEN' && item.status === 'PENDING';
  }

  protected categoryChosen(categoryId: string | null, item: ProposalItem): void {
    if (categoryId && categoryId !== item.view.categoryId) this.category.emit({ item, categoryId });
  }

  protected badge(status: string): string {
    return BADGE[status] ?? '';
  }

  protected date(value: string): string {
    return formatDate(parseLocalDate(value));
  }


  protected checked(event: Event): boolean {
    return (event.target as HTMLInputElement).checked;
  }
}
