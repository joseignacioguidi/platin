import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { LucideSendHorizontal, LucideSparkles, LucideSquarePen, LucideX } from '@lucide/angular';
import { PlButton } from '@platin/web-ui';
import { errorMessage } from '../../core/errors';
import { AgentMessageView } from './agent-message';
import { AgentStore } from './agent.store';
import { AGENT_TEXTS } from './agent.texts';

/**
 * The agent (AGT-01): the consent the first time (AGT-07), the conversation and the box to
 * write. The same component goes in the desktop side panel and in the phone's sheet.
 */
@Component({
  selector: 'pl-agent-panel',
  imports: [
    PlButton,
    AgentMessageView,
    LucideSparkles,
    LucideSquarePen,
    LucideX,
    LucideSendHorizontal,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    <header class="flex items-center gap-2 border-b border-line-soft px-4 py-2">
      <span
        class="flex size-9 items-center justify-center rounded-full bg-brand-soft text-brand-strong"
        aria-hidden="true"
      >
        <svg lucideSparkles [size]="18"></svg>
      </span>
      <h2 class="flex-1 text-lg font-bold" [id]="titleId">{{ t.title }}</h2>
      @if (usageText(); as usage) {
        <span class="font-amount text-xs text-muted tabular-nums">{{ usage }}</span>
      }
      @if (store.enabled()) {
        <button
          plButton="ghost"
          size="icon"
          type="button"
          [attr.aria-label]="t.newConversation"
          [attr.title]="t.newConversation"
          [disabled]="store.sending()"
          (click)="store.newConversation()"
        >
          <svg lucideSquarePen [size]="20" aria-hidden="true"></svg>
        </button>
      }
      <button
        plButton="ghost"
        size="icon"
        type="button"
        [attr.aria-label]="t.close"
        (click)="closed.emit()"
      >
        <svg lucideX [size]="20" aria-hidden="true"></svg>
      </button>
    </header>

    @if (!store.enabled()) {
      <!-- AGT-07: explicit consent before anything is sent. -->
      <div class="flex flex-1 flex-col gap-4 overflow-y-auto px-5 py-5">
        <h3 class="text-xl font-extrabold">{{ a.title }}</h3>
        <dl class="flex flex-col gap-3 text-[15px]">
          <div>
            <dt class="font-bold">{{ a.what }}</dt>
            <dd class="text-muted">{{ a.whatBody }}</dd>
          </div>
          <div>
            <dt class="font-bold">{{ a.who }}</dt>
            <dd class="text-muted">{{ a.whoBody(store.status()?.provider || 'OpenAI') }}</dd>
          </div>
          <div>
            <dt class="font-bold">{{ a.why }}</dt>
            <dd class="text-muted">{{ a.whyBody }}</dd>
          </div>
        </dl>
        <p class="rounded-2xl bg-field px-4 py-3 text-sm">{{ a.advice }}</p>
        @if (activationError()) {
          <p class="rounded-2xl bg-expense-soft px-4 py-3 text-sm" role="alert">
            {{ activationError() }}
          </p>
        }
        <div class="mt-auto flex flex-col gap-2">
          <button plButton size="lg" type="button" [disabled]="activating()" (click)="activate()">
            {{ a.accept }}
          </button>
          <button plButton="ghost" type="button" (click)="closed.emit()">{{ a.decline }}</button>
        </div>
      </div>
    } @else {
      <div
        #scroller
        class="flex flex-1 flex-col gap-5 overflow-y-auto px-4 py-4"
        role="log"
        aria-live="polite"
        [attr.aria-labelledby]="titleId"
      >
        @if (store.messages().length === 0 && !store.pending()) {
          <div class="flex flex-col gap-3">
            <p class="text-[15px] text-muted">{{ t.intro }}</p>
            <div class="flex flex-col gap-2">
              @for (example of t.examples; track example) {
                <button
                  type="button"
                  class="min-h-11 rounded-2xl border border-line px-4 py-2 text-left text-sm hover:bg-field"
                  (click)="send(example)"
                >
                  {{ example }}
                </button>
              }
            </div>
          </div>
        }
        @for (message of store.messages(); track message.id; let last = $last) {
          <pl-agent-message
            [message]="message"
            [interactive]="last && !store.sending()"
            (chose)="send($event)"
            (navigated)="navigated.emit()"
          />
        }
        @if (store.pending(); as pending) {
          <div class="flex flex-col gap-1 text-[15px]" aria-busy="true">
            @if (pending.text) {
              <p class="whitespace-pre-wrap">{{ pending.text }}</p>
            } @else {
              <p class="animate-pulse text-sm text-muted">{{ toolLabel(pending.tool) }}</p>
            }
          </div>
        }
        @if (store.error(); as error) {
          <p class="rounded-2xl bg-expense-soft px-4 py-3 text-sm" role="alert">{{ error }}</p>
        }
      </div>

      <form
        class="flex items-end gap-2 border-t border-line-soft px-3 py-2"
        (submit)="$event.preventDefault(); send(draft())"
      >
        <label class="sr-only" for="agent-input">{{ t.placeholder }}</label>
        <textarea
          id="agent-input"
          #input
          rows="1"
          maxlength="2000"
          class="max-h-36 min-h-11 flex-1 resize-none rounded-2xl bg-field px-4 py-2.5 text-[15px] outline-none focus-visible:ring-2 focus-visible:ring-brand"
          [placeholder]="t.placeholder"
          [value]="draft()"
          [disabled]="store.atLimit()"
          (input)="draft.set(value($event))"
          (keydown.enter)="onEnter($event)"
        ></textarea>
        <button
          plButton
          size="icon"
          type="submit"
          [attr.aria-label]="t.send"
          [disabled]="!draft().trim() || store.sending() || store.atLimit()"
        >
          <svg lucideSendHorizontal [size]="20" aria-hidden="true"></svg>
        </button>
      </form>
    }
  `,
})
export class AgentPanel {
  readonly closed = output<void>();
  /** A link of an answer was followed. */
  readonly navigated = output<void>();

  protected readonly t = AGENT_TEXTS;
  protected readonly a = AGENT_TEXTS.activation;
  protected readonly store = inject(AgentStore);
  protected readonly titleId = 'agent-panel-title';
  protected readonly draft = signal('');
  protected readonly activating = signal(false);
  protected readonly activationError = signal<string | null>(null);
  private readonly scroller = viewChild<ElementRef<HTMLElement>>('scroller');

  protected readonly usageText = computed(() => {
    const usage = this.store.status()?.usage;
    if (!this.store.enabled() || !usage || usage.maxMessagesPerDay === null) return null;
    return this.t.usage(usage.messagesToday, usage.maxMessagesPerDay);
  });

  constructor() {
    void this.store.ensureStatus();
    // Follow the conversation as it grows.
    afterRenderEffect(() => {
      this.store.messages();
      this.store.pending();
      const element = this.scroller()?.nativeElement;
      if (element) element.scrollTop = element.scrollHeight;
    });
  }

  protected async activate(): Promise<void> {
    this.activating.set(true);
    this.activationError.set(null);
    try {
      await this.store.activate();
    } catch (error) {
      this.activationError.set(errorMessage(error));
    } finally {
      this.activating.set(false);
    }
  }

  protected send(text: string): void {
    if (!text.trim()) return;
    this.draft.set('');
    void this.store.send(text);
  }

  /** Enter sends; Shift+Enter breaks the line. */
  protected onEnter(event: Event): void {
    const keyboard = event as KeyboardEvent;
    if (keyboard.shiftKey || keyboard.isComposing) return;
    event.preventDefault();
    this.send(this.draft());
  }

  protected toolLabel(tool: string | null): string {
    return tool ? (this.t.tools[tool] ?? this.t.working) : this.t.thinking;
  }

  protected value(event: Event): string {
    return (event.target as HTMLTextAreaElement).value;
  }
}
