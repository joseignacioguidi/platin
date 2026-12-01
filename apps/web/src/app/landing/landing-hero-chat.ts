import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { LANDING_TEXTS } from './landing.texts';

/**
 * LAN-04: the hero's chat box, a question with its sample answer. The field doesn't talk: it is a
 * link to sign up that looks like a field (not an `<input>` whose text would go nowhere), and
 * starting to type on it also takes you there. The suggested questions lead to the agent section.
 */
@Component({
  selector: 'pl-landing-hero-chat',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex w-full max-w-[620px] flex-col gap-4' },
  template: `
    <div
      class="flex flex-col gap-3.5 rounded-[24px] border-2 border-ink bg-surface p-3.5 text-left shadow-[6px_6px_0_var(--color-ink)] sm:p-4.5"
    >
      <p
        class="m-0 max-w-[85%] self-end rounded-[14px_14px_4px_14px] bg-ink px-3.5 py-2 text-[15px] text-on-ink"
      >
        {{ t.question }}
      </p>
      <!-- One span per part with no spaces inside: the text carries its own spacing. -->
      <p class="m-0 px-1 text-base leading-[1.45]">
        @for (part of t.answer; track $index) {
          <span
            [class]="
              part.amount
                ? 'font-amount font-bold whitespace-nowrap' + (part.short ? ' text-expense-ink' : '')
                : ''
            "
            >{{ part.text }}</span
          >
        }
      </p>
      <a
        routerLink="/registro"
        class="flex min-h-13 items-center gap-2.5 rounded-full border-2 border-ink bg-canvas py-1 pl-4.5 pr-1"
        (keydown)="onType($event)"
      >
        <span class="min-w-0 flex-1 truncate text-[15px] text-muted">{{ t.placeholder }}</span>
        <span
          class="flex min-h-11 items-center whitespace-nowrap rounded-full bg-ink px-4 text-[15px] font-bold text-on-ink sm:px-5"
          >{{ t.button }}</span
        >
      </a>
    </div>
    <ul
      class="m-0 flex list-none flex-wrap justify-center gap-2 p-0"
      [attr.aria-label]="t.suggestionsLabel"
    >
      @for (suggestion of t.suggestions; track suggestion) {
        <li>
          <a
            href="#agente"
            class="flex min-h-11 items-center rounded-full border-2 border-ink bg-surface px-4 text-[15px] font-semibold hover:bg-canvas"
            >{{ suggestion }}</a
          >
        </li>
      }
    </ul>
  `,
})
export class LandingHeroChat {
  private readonly router = inject(Router);
  protected readonly t = LANDING_TEXTS.heroChat;

  /** Typing a character on the field (as if it were one) opens the sign-up. */
  protected onType(event: KeyboardEvent): void {
    if (event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === ' ') return;
    event.preventDefault();
    void this.router.navigateByUrl('/registro');
  }
}
