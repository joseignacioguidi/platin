import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  input,
  signal,
} from '@angular/core';
import type { AgentProposal, ProposalItem } from '@platin/contracts';
import { compareDates, normalizeText, parseLocalDate } from '@platin/domain';
import { PlButton, PlCategorySelect, PlMoney } from '@platin/web-ui';
import { messageForCode } from '../../core/errors';
import { Today } from '../../core/today';
import { CategoriesStore } from '../categories/categories.store';
import { QuickEntryLauncher } from '../quick-entry/quick-entry-launcher';
import { AgentInline } from './agent-inline';
import { AgentStore } from './agent.store';
import { HoldingsReview } from './holdings-review';
import { StatementReview } from './statement-review';
import { AGENT_TEXTS } from './agent.texts';

/** The rule BOT-03 offers after choosing a category: the first word of the reason. */
interface RuleOffer {
  pattern: string;
  categoryId: string;
  categoryName: string;
}

/**
 * AGT-04/05: what the agent prepared, item by item with its box, and [Confirmar] [Cancelar];
 * "Editar" opens the quick entry with the item's data. Once confirmed, [Deshacer] for 5 minutes.
 */
@Component({
  selector: 'pl-proposal-card',
  imports: [PlButton, PlMoney, PlCategorySelect, AgentInline, StatementReview, HoldingsReview],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    @let p = proposal();
    <section
      class="flex flex-col gap-3 rounded-2xl border border-line p-3"
      [attr.aria-label]="t.title"
    >
      @if (p.review; as review) {
        @if (review.kind === 'STATEMENT') {
          <pl-statement-review
            [review]="review"
            [proposal]="p"
            [busy]="busy()"
            (toggled)="setChecked($event.item, $event.checked)"
            (category)="setCategory($event.item, $event.categoryId)"
          />
        } @else {
          <pl-holdings-review
            [review]="review"
            [proposal]="p"
            [busy]="busy() || store.sending()"
            (toggled)="setChecked($event.item, $event.checked)"
            (remap)="remap()"
          />
        }
      }
      <ul class="flex flex-col divide-y divide-line-soft">
        @for (item of listed(); track item.id) {
          <li class="flex flex-col gap-2 py-2.5 first:pt-0 last:pb-0">
            <div class="flex items-start gap-3">
              @if (open() && item.status === 'PENDING') {
                <input
                  type="checkbox"
                  class="mt-1 size-5 shrink-0 accent-brand"
                  [id]="'item-' + item.id"
                  [checked]="item.checked"
                  [disabled]="busy() || item.view.missingCategory"
                  (change)="toggle(item, $event)"
                />
              }
              <label class="flex min-w-0 flex-1 flex-col" [attr.for]="'item-' + item.id">
                <span class="flex items-baseline justify-between gap-2">
                  <span class="font-semibold">{{ item.view.title }}</span>
                  @if (item.view.amount; as amount) {
                    <pl-money
                      class="font-semibold whitespace-nowrap"
                      [amount]="amount.amount"
                      [currency]="amount.currency"
                    />
                  }
                </span>
                <pl-agent-inline class="text-sm text-muted" [text]="item.view.details.join(' · ')" />
                @if (item.status !== 'PENDING') {
                  <span class="text-xs font-semibold text-muted">{{ t.itemStatus[item.status] }}</span>
                }
              </label>
            </div>
            @if (open() && item.status === 'PENDING' && item.view.categoryKind; as kind) {
              @if (item.view.missingCategory) {
                <pl-category-select
                  [kind]="kind"
                  [label]="t.chooseCategory"
                  [categories]="categories.categories()"
                  [recentIds]="categories.recentIds()"
                  [value]="null"
                  (valueChange)="setCategory(item, $event)"
                />
              }
            }
            @if (item.error) {
              <p class="rounded-xl bg-expense-soft px-3 py-2 text-sm" role="alert">
                {{ t.itemFailed(errorText(item.error)) }}
              </p>
            }
            @if (open() && item.status === 'PENDING' && item.view.draft) {
              <button
                plButton="ghost"
                size="sm"
                type="button"
                class="self-start"
                [disabled]="busy()"
                (click)="edit(item)"
              >
                {{ t.edit }}
              </button>
            }
          </li>
        }
      </ul>

      @if (rule(); as offer) {
        <div class="flex flex-col gap-2 rounded-xl bg-field px-3 py-2.5 text-sm">
          <p>{{ t.ruleOffer(offer.pattern, offer.categoryName) }}</p>
          <div class="flex gap-2">
            <button plButton size="sm" type="button" (click)="saveRule(offer)">{{ t.yes }}</button>
            <button plButton="ghost" size="sm" type="button" (click)="rule.set(null)">
              {{ t.no }}
            </button>
          </div>
        </div>
      }

      @if (error()) {
        <p class="rounded-xl bg-expense-soft px-3 py-2 text-sm" role="alert">{{ error() }}</p>
      }

      @if (open()) {
        <div class="flex flex-wrap gap-2">
          <button
            plButton
            size="sm"
            type="button"
            [disabled]="busy() || checkedCount() === 0"
            (click)="confirm()"
          >
            {{ t.confirm(checkedCount()) }}
          </button>
          <button plButton="secondary" size="sm" type="button" [disabled]="busy()" (click)="cancel()">
            {{ t.cancel }}
          </button>
        </div>
      } @else {
        <div class="flex flex-wrap items-center gap-2 text-sm">
          <span class="font-semibold" role="status">{{ t.status[statusKey()] }}</span>
          @if (canUndo()) {
            <button plButton="secondary" size="sm" type="button" [disabled]="busy()" (click)="undo()">
              {{ t.undo }}
            </button>
          }
        </div>
      }
    </section>
  `,
})
export class ProposalCard {
  readonly proposal = input.required<AgentProposal>();

  protected readonly t = AGENT_TEXTS.proposal;
  protected readonly store = inject(AgentStore);
  private readonly quickEntry = inject(QuickEntryLauncher);
  private readonly today = inject(Today);
  protected readonly categories = inject(CategoriesStore);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly rule = signal<RuleOffer | null>(null);
  /** Ticks every 15 s so "Deshacer" goes away when its 5 minutes end. */
  private readonly now = signal(Date.now());

  protected readonly open = computed(() => this.proposal().status === 'OPEN');
  /** With a review table (IMP-02), its rows are the items; the list shows the rest (the closing). */
  protected readonly listed = computed(() => {
    const proposal = this.proposal();
    const review = proposal.review;
    const inTable = new Set(
      review?.kind === 'STATEMENT'
        ? review.lines.map((line) => line.itemId)
        : (review?.rows.map((row) => row.itemId) ?? []),
    );
    return proposal.items.filter((item) => !inTable.has(item.id));
  });
  protected readonly checkedCount = computed(
    () => this.proposal().items.filter((item) => item.status === 'PENDING' && item.checked).length,
  );
  protected readonly canUndo = computed(() => {
    const until = this.proposal().undoUntil;
    return this.proposal().status === 'CONFIRMED' && !!until && Date.parse(until) > this.now();
  });
  protected readonly statusKey = computed(() => this.proposal().status as Exclude<AgentProposal['status'], 'OPEN'>);

  constructor() {
    const timer = setInterval(() => this.now.set(Date.now()), 15_000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  protected errorText(code: string): string {
    return this.t.errors[code] ?? messageForCode(code) ?? '';
  }

  protected toggle(item: ProposalItem, event: Event): void {
    this.setChecked(item, (event.target as HTMLInputElement).checked);
  }

  protected setChecked(item: ProposalItem, checked: boolean): void {
    void this.run(() => this.store.updateItem(this.proposal(), item.id, { checked }));
  }

  protected async setCategory(item: ProposalItem, categoryId: string | null): Promise<void> {
    if (!categoryId) return;
    await this.run(() => this.store.updateItem(this.proposal(), item.id, { categoryId }));
    // BOT-03: learn the merchant from the first word of the reason.
    const pattern = normalizeText(item.view.draft?.description ?? '').split(' ')[0];
    const category = this.categories.categories().find((c) => c.id === categoryId);
    if (pattern && pattern.length >= 2 && category) {
      this.rule.set({ pattern, categoryId, categoryName: category.name });
    }
  }

  protected async saveRule(offer: RuleOffer): Promise<void> {
    this.rule.set(null);
    await this.run(() => this.store.createRule(offer.pattern, offer.categoryId));
  }

  protected confirm(): Promise<void> {
    const ids = this.proposal()
      .items.filter((item) => item.status === 'PENDING' && item.checked)
      .map((item) => item.id);
    return this.run(() => this.store.confirm(this.proposal(), ids));
  }

  /** IMP-06: "las columnas están mal" — the agent reads the file with a new mapping. */
  protected remap(): void {
    void this.store.send(AGENT_TEXTS.holdings.wrongColumnsText);
  }

  protected cancel(): Promise<void> {
    return this.run(() => this.store.cancel(this.proposal()));
  }

  protected undo(): Promise<void> {
    return this.run(() => this.store.undo(this.proposal()));
  }

  /** "Editar" (AGT-04): the quick entry with the item; saved there, it leaves the proposal. */
  protected async edit(item: ProposalItem): Promise<void> {
    const draft = item.view.draft;
    if (!draft) return;
    const date = parseLocalDate(draft.date);
    const saved = await this.quickEntry.openWith({
      draft: {
        type: draft.type,
        amount: draft.amount,
        currency: draft.currency,
        source: draft.source,
        installments: draft.installments,
        date,
        scheduled: compareDates(date, this.today.date()) > 0,
        description: draft.description,
        categoryId: draft.categoryId,
      },
      pocketId: draft.pocketId,
    });
    if (saved) await this.run(() => this.store.updateItem(this.proposal(), item.id, { edited: true }));
  }

  private async run(work: () => Promise<unknown>): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      await work();
    } catch (error) {
      this.error.set(this.t.errors[codeOf(error)] ?? messageForCode(codeOf(error)) ?? this.t.failed);
    } finally {
      this.busy.set(false);
    }
  }
}

function codeOf(error: unknown): string {
  const body = (error as { error?: { code?: unknown } })?.error;
  return typeof body?.code === 'string' ? body.code : 'UNKNOWN';
}
