import { ChangeDetectionStrategy, Component, ElementRef, viewChild } from '@angular/core';
import { LucideMessageCircle } from '@lucide/angular';
import { PlWink } from '@platin/web-ui';
import { LANDING_TEXTS } from './landing.texts';
import { MESSAGE_STAGGER_MS, messageReveal, REVEAL_STYLES } from './landing-reveal';

const HEADING = 'm-0 font-bold leading-[0.95] tracking-[-0.05em]';

/**
 * LAN-03, inside the "Telegram · WhatsApp" tab of the integrations since LAN-04: "Cargá un gasto
 * mandando un mensaje". The drawn conversation is hidden from screen readers, which read its
 * summary instead; its buttons are drawings (spans), not controls. No Telegram or WhatsApp logos:
 * a generic chat icon in ink.
 */
@Component({
  selector: 'pl-landing-chat',
  imports: [PlWink, LucideMessageCircle],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  styles: REVEAL_STYLES,
  template: `
    <div class="flex flex-wrap items-center gap-10 sm:gap-14">
      <div class="flex flex-[1_1_420px] flex-col gap-5.5">
        <h3 [class]="heading + ' text-[clamp(32px,4vw,48px)]'">{{ t.title }}</h3>
        <p class="m-0 max-w-[480px] text-lg leading-normal sm:text-[19px]">{{ t.body }}</p>
        <ol class="m-0 hidden list-none flex-col gap-2.5 p-0 text-[17px] sm:flex">
          @for (step of t.steps; track $index) {
            <li class="flex items-baseline gap-3">
              <span class="font-amount font-bold">{{ $index + 1 }}</span>
              {{ step }}
            </li>
          }
        </ol>
        <p class="m-0 text-[17px] font-bold sm:hidden">{{ t.stepsShort }}</p>
        <ul class="m-0 flex list-none flex-wrap gap-2.5 p-0" [attr.aria-label]="t.channelsLabel">
          @for (channel of t.channels; track channel.name) {
            <li
              class="inline-flex min-h-10 items-center gap-2 rounded-full border-2 border-ink px-4"
              [class]="channel.available ? 'bg-surface font-bold' : 'border-dashed font-semibold'"
            >
              <svg lucideMessageCircle [size]="16" aria-hidden="true"></svg>
              {{ channel.name }}
            </li>
          }
        </ul>
      </div>

      <div
        class="mx-auto flex min-w-0 max-w-[460px] flex-[1_1_380px] flex-col overflow-hidden rounded-[36px] border-2 border-ink bg-surface"
      >
        <p class="sr-only">{{ t.summary }}</p>
        <div class="flex items-center gap-3 border-b-2 border-ink px-5 py-4" aria-hidden="true">
          <span
            class="flex size-10 items-center justify-center rounded-full border-2 border-ink bg-brand"
          >
            <pl-wink class="w-[18px]" />
          </span>
          <span class="flex flex-col">
            <strong>{{ t.botName }}</strong>
            <span class="text-[13px] text-muted">{{ t.botKind }}</span>
          </span>
        </div>
        <div #conversation class="flex flex-col gap-3 p-5" aria-hidden="true">
          @for (message of t.messages; track $index) {
            @if (message.from === 'me') {
              <div
                data-chat-message
                class="max-w-[80%] self-end rounded-[22px_22px_6px_22px] bg-ink px-4 py-3 font-amount text-on-ink"
                [class.msg-waiting]="reveal() === 'waiting'"
                [class.msg-in]="reveal() === 'in'"
                [style.animation-delay.ms]="reveal() === 'in' ? $index * stagger : null"
              >
                {{ message.parts[0].text }}
              </div>
            } @else {
              <div
                data-chat-message
                class="flex max-w-[88%] flex-col gap-2.5 self-start rounded-[22px_22px_22px_6px] border-2 border-ink bg-field px-4 py-3.5 leading-[1.4]"
                [class.msg-waiting]="reveal() === 'waiting'"
                [class.msg-in]="reveal() === 'in'"
                [style.animation-delay.ms]="reveal() === 'in' ? $index * stagger : null"
              >
                <!-- One span per part with no spaces inside: the text carries its own spacing. -->
                <span>
                  @for (part of message.parts; track $index) {
                    <span
                      [class]="
                        part.amount
                          ? 'font-amount whitespace-nowrap'
                          : part.strong
                            ? 'font-bold'
                            : ''
                      "
                      >{{ part.text }}</span
                    >
                    @if (part.breakAfter) {
                      <br />
                    }
                  }
                </span>
                @if (message.buttons) {
                  <span class="flex flex-wrap gap-2">
                    @for (button of message.buttons; track button; let first = $first) {
                      <span
                        class="inline-flex min-h-10 items-center rounded-full border-2 border-ink px-3.5 text-sm font-bold"
                        [class]="first ? 'bg-brand' : 'bg-surface'"
                        >{{ button }}</span
                      >
                    }
                  </span>
                }
              </div>
            }
          }
        </div>
        <div
          class="mx-4 mb-4 flex min-h-12 items-center rounded-full border-2 border-ink px-4.5 text-[15px] text-muted"
          aria-hidden="true"
        >
          {{ t.inputHint }}
        </div>
      </div>
    </div>
  `,
})
export class LandingChat {
  protected readonly t = LANDING_TEXTS.chat;
  protected readonly heading = HEADING;
  protected readonly stagger = MESSAGE_STAGGER_MS;
  private readonly conversation = viewChild.required<ElementRef<HTMLElement>>('conversation');
  /** Prerendered `still`: the HTML carries every message, visible without JavaScript. */
  protected readonly reveal = messageReveal(() => this.conversation().nativeElement);
}
