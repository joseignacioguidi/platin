import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { LucideSparkles, LucideTrash2 } from '@lucide/angular';
import type { AgentConversationSummary } from '@platin/contracts';
import { localDateAt } from '@platin/domain';
import { formatDate, PlButton } from '@platin/web-ui';
import { errorMessage } from '../../core/errors';
import { PROFILE_GROUP } from '../settings/profile-group';
import { AgentLauncher } from './agent-launcher';
import { AgentStore } from './agent.store';
import { AGENT_TEXTS } from './agent.texts';

/**
 * Perfil › Agente (AGT-07 to 09): turn it on or off, today's usage and the conversations of the
 * last 30 days. Hidden when the server has no agent or the plan does not include it.
 */
@Component({
  selector: 'pl-agent-settings',
  imports: [PlButton, LucideSparkles, LucideTrash2],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (store.available() && store.status()?.inPlan) {
      <section [class]="group.section" aria-labelledby="agent-settings-title">
        <h2 id="agent-settings-title" [class]="group.title">{{ t.title }}</h2>
        <div [class]="group.body">
          <div class="flex flex-wrap items-center gap-3">
            <span
              class="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand-strong"
              aria-hidden="true"
            >
              <svg lucideSparkles [size]="20"></svg>
            </span>
            <p class="min-w-0 flex-[1_1_12rem] text-sm text-muted">{{ statusText() }}</p>
            @if (store.enabled()) {
              <button
                plButton="secondary"
                size="sm"
                type="button"
                class="text-expense-ink!"
                aria-describedby="agent-deactivate-hint"
                [disabled]="busy()"
                (click)="deactivate()"
              >
                {{ t.deactivate }}
              </button>
              <span id="agent-deactivate-hint" class="sr-only">{{ t.deactivateHint }}</span>
            } @else {
              <button plButton size="sm" type="button" (click)="launcher.open()">
                {{ t.activate }}
              </button>
            }
          </div>

          @if (error()) {
            <p class="rounded-2xl bg-expense-soft px-4 py-3 text-sm" role="alert">{{ error() }}</p>
          }

          @if (store.enabled()) {
            <p class="font-amount text-sm tabular-nums">{{ usageText() }}</p>
            <div class="flex flex-col gap-2 border-t border-line-soft pt-4">
              <h3 class="text-[15px] font-bold">{{ t.history }}</h3>
              @if (conversations().length === 0) {
                <p class="text-[13px] text-muted">{{ t.empty }}</p>
              } @else {
                <ul class="flex flex-col divide-y divide-line-soft">
                  @for (item of conversations(); track item.id) {
                    <li class="flex min-h-14 items-center gap-2 py-1">
                      <button
                        type="button"
                        class="min-h-11 min-w-0 flex-1 rounded-xl px-1 text-left hover:bg-field"
                        [attr.aria-label]="t.open(item.title)"
                        (click)="openConversation(item)"
                      >
                        <span class="block truncate text-[15px]">{{ item.title }}</span>
                        <span class="block text-xs text-muted">{{ when(item.lastMessageAt) }}</span>
                      </button>
                      <button
                        plButton="ghost"
                        size="icon"
                        type="button"
                        [attr.aria-label]="t.removeOne(item.title)"
                        (click)="removeOne(item)"
                      >
                        <svg lucideTrash2 [size]="18" aria-hidden="true"></svg>
                      </button>
                    </li>
                  }
                </ul>
                <button plButton="secondary" type="button" class="self-start" (click)="removeAll()">
                  {{ t.removeAll }}
                </button>
              }
            </div>
          }
        </div>
      </section>
    }
  `,
})
export class AgentSettings {
  protected readonly t = AGENT_TEXTS.settings;
  protected readonly group = PROFILE_GROUP;
  protected readonly store = inject(AgentStore);
  protected readonly launcher = inject(AgentLauncher);
  protected readonly conversations = signal<AgentConversationSummary[]>([]);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly statusText = computed(() => {
    const status = this.store.status();
    return status?.enabled && status.enabledAt
      ? this.t.on(formatDate(localDateAt(new Date(status.enabledAt))))
      : this.t.off;
  });
  protected readonly usageText = computed(() => {
    const usage = this.store.status()?.usage;
    return usage ? this.t.usageToday(usage.messagesToday, usage.maxMessagesPerDay) : '';
  });

  constructor() {
    void this.store.loadStatus();
    // The list follows the status (on, off) and the open conversation (a new one appears).
    effect(() => {
      this.store.conversationId();
      if (this.store.enabled()) void this.reload();
      else this.conversations.set([]);
    });
  }

  protected when(iso: string): string {
    return formatDate(localDateAt(new Date(iso)));
  }

  protected async openConversation(item: AgentConversationSummary): Promise<void> {
    await this.run(() => this.store.open(item.id));
    this.launcher.open();
  }

  protected removeOne(item: AgentConversationSummary): Promise<void> {
    return this.run(async () => {
      await this.store.remove(item.id);
      await this.reload();
    });
  }

  protected removeAll(): Promise<void> {
    return this.run(async () => {
      await this.store.removeAll();
      this.conversations.set([]);
    });
  }

  protected deactivate(): Promise<void> {
    return this.run(() => this.store.deactivate());
  }

  private async reload(): Promise<void> {
    try {
      this.conversations.set(await this.store.list());
    } catch (error) {
      this.error.set(errorMessage(error));
    }
  }

  private async run(work: () => Promise<unknown>): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      await work();
    } catch (error) {
      this.error.set(errorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }
}
