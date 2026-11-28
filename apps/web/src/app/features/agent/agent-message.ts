import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { LucideArrowRight, LucideFileText } from '@lucide/angular';
import type { AgentMessage } from '@platin/contracts';
import { parseLocalDate } from '@platin/domain';
import { formatDate, PlMoney } from '@platin/web-ui';
import { agentLines } from './agent-text';
import { ProposalCard } from './proposal-card';

/** One message of the conversation: its text, tables, links and options (AGT-02, 03, 06). */
@Component({
  selector: 'pl-agent-message',
  imports: [PlMoney, RouterLink, LucideArrowRight, LucideFileText, ProposalCard],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-2' },
  template: `
    @if (message().role === 'USER') {
      @for (block of message().blocks; track $index) {
        @if (block.kind === 'file') {
          <p class="ml-auto flex max-w-[85%] items-center gap-2 rounded-2xl border border-line px-3 py-2 text-sm">
            <svg lucideFileText [size]="16" aria-hidden="true"></svg>
            <span class="truncate">{{ block.fileName }}</span>
          </p>
        }
      }
      <p
        class="ml-auto max-w-[85%] rounded-2xl rounded-br-md bg-brand-soft px-4 py-2.5 text-[15px] whitespace-pre-wrap"
      >
        {{ message().content }}
      </p>
    } @else {
      <div class="flex max-w-full flex-col gap-1.5 text-[15px] leading-relaxed">
        @for (line of lines(); track $index) {
          <p [class]="line.kind === 'item' ? 'flex gap-2 pl-1' : ''">
            @if (line.kind === 'item') {
              <span class="text-muted" aria-hidden="true">•</span>
            }
            <span>
              @for (part of line.parts; track $index) {
                @if (part.kind === 'money') {
                  <pl-money [amount]="part.amount" [currency]="part.currency" />
                } @else if (part.bold) {
                  <strong>{{ part.text }}</strong>
                } @else {
                  {{ part.text }}
                }
              }
            </span>
          </p>
        }
      </div>
      @if (message().proposal; as proposal) {
        <pl-proposal-card [proposal]="proposal" />
      }
      @for (block of message().blocks; track $index) {
        @switch (block.kind) {
          @case ('table') {
            <div class="overflow-x-auto rounded-2xl border border-line-soft">
              <table class="w-full text-sm">
                @if (block.title) {
                  <caption class="px-3 pt-2.5 text-left text-[13px] font-bold text-muted">
                    {{ block.title }}
                  </caption>
                }
                <thead>
                  <tr class="border-b border-line-soft text-xs text-muted">
                    @for (column of block.columns; track $index) {
                      <th
                        scope="col"
                        class="px-3 py-2 font-semibold"
                        [class.text-right]="column.align === 'end'"
                        [class.text-left]="column.align !== 'end'"
                      >
                        {{ column.label }}
                      </th>
                    }
                  </tr>
                </thead>
                <tbody class="divide-y divide-line-soft">
                  @for (row of block.rows; track $index) {
                    <tr>
                      @for (cell of row; track $index; let i = $index) {
                        <td
                          class="px-3 py-2 align-top"
                          [class.text-right]="block.columns[i]?.align === 'end'"
                        >
                          @switch (cell.type) {
                            @case ('money') {
                              <pl-money
                                class="whitespace-nowrap"
                                [amount]="cell.amount"
                                [currency]="cell.currency"
                              />
                            }
                            @case ('date') {
                              <span class="font-amount whitespace-nowrap tabular-nums">{{
                                date(cell.value)
                              }}</span>
                            }
                            @default {
                              {{ cell.value }}
                            }
                          }
                        </td>
                      }
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }
          @case ('link') {
            <a
              [routerLink]="block.path"
              class="inline-flex min-h-11 items-center gap-2 self-start rounded-full border border-line px-4 text-sm font-semibold hover:bg-field"
              (click)="navigated.emit()"
            >
              {{ block.label }}
              <svg lucideArrowRight [size]="16" aria-hidden="true"></svg>
            </a>
          }
          @case ('choices') {
            <div class="flex flex-wrap gap-2">
              @for (option of block.options; track option) {
                <button
                  type="button"
                  class="min-h-11 rounded-full border border-brand px-4 text-sm font-semibold text-brand-strong hover:bg-brand-soft disabled:opacity-50"
                  [disabled]="!interactive()"
                  (click)="chose.emit(option)"
                >
                  {{ option }}
                </button>
              }
            </div>
          }
        }
      }
    }
  `,
})
export class AgentMessageView {
  readonly message = input.required<AgentMessage>();
  /** Options can be tapped only on the last answer. */
  readonly interactive = input(false);
  readonly chose = output<string>();
  /** A link was followed (the sheet closes on a phone). */
  readonly navigated = output<void>();

  protected readonly lines = computed(() => agentLines(this.message().content));

  protected date(value: string): string {
    return formatDate(parseLocalDate(value));
  }
}
