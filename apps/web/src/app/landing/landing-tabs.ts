import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  Directive,
  ElementRef,
  inject,
  Injector,
  input,
  signal,
  viewChildren,
  type WritableSignal,
} from '@angular/core';

export interface LandingTab {
  id: string;
  label: string;
}

/**
 * State of a set of tabs in the landing (LAN-04). Until the page hydrates there's no tablist and
 * every panel shows, one under the other: that's the prerendered HTML and what's seen without
 * JavaScript.
 */
export class LandingTabsState {
  readonly selected: WritableSignal<string>;
  /** True once the tablist is drawn in the browser. */
  readonly ready = signal(false);

  constructor(
    readonly prefix: string,
    readonly label: string,
    readonly tabs: readonly LandingTab[],
  ) {
    this.selected = signal(tabs[0].id);
  }

  tabId(id: string): string {
    return `${this.prefix}-tab-${id}`;
  }

  panelId(id: string): string {
    return `${this.prefix}-panel-${id}`;
  }
}

/**
 * Brings the section the URL points to (/#planes) back into view. Hiding the panels of a tablist
 * above it moves it up; and in a client navigation the deferred sections arrive after the router
 * scrolled. Within its scroll margin it counts as already there.
 */
function keepHashTargetInView(): void {
  const id = decodeURIComponent(location.hash.slice(1));
  const target = id ? document.getElementById(id) : null;
  if (target && Math.abs(target.getBoundingClientRect().top) > 24) target.scrollIntoView();
}

const TONES = {
  light: {
    on: 'border-ink bg-ink text-on-ink',
    off: 'border-ink bg-surface text-ink hover:bg-canvas',
  },
  dark: {
    on: 'border-brand bg-brand text-ink',
    off: 'border-on-ink bg-transparent text-on-ink hover:bg-on-ink/10',
  },
} as const;

/**
 * The tablist (WAI-ARIA tabs with automatic activation): the arrows, Home and End move between
 * tabs and select them; Tab leaves the tablist for the open panel.
 */
@Component({
  selector: 'pl-landing-tablist',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'contents' },
  template: `
    @if (state().ready()) {
      <div
        role="tablist"
        class="flex flex-wrap gap-2"
        [attr.aria-label]="state().label"
      >
        @for (tab of state().tabs; track tab.id) {
          <button
            #tab
            type="button"
            role="tab"
            class="min-h-11 rounded-full border-2 px-5 text-[15px] font-semibold"
            [class]="state().selected() === tab.id ? tone().on : tone().off"
            [id]="state().tabId(tab.id)"
            [attr.aria-selected]="state().selected() === tab.id"
            [attr.aria-controls]="state().panelId(tab.id)"
            [tabIndex]="state().selected() === tab.id ? 0 : -1"
            (click)="state().selected.set(tab.id)"
            (keydown)="onKey($event)"
          >
            {{ tab.label }}
          </button>
        }
      </div>
    }
  `,
})
export class LandingTablist {
  readonly state = input.required<LandingTabsState>();
  readonly variant = input<keyof typeof TONES>('light');
  protected readonly tone = computed(() => TONES[this.variant()]);
  private readonly buttons = viewChildren<ElementRef<HTMLButtonElement>>('tab');

  constructor() {
    const injector = inject(Injector);
    afterNextRender(() => {
      this.state().ready.set(true);
      afterNextRender(keepHashTargetInView, { injector });
    });
  }

  protected onKey(event: KeyboardEvent): void {
    const tabs = this.state().tabs;
    const current = tabs.findIndex((tab) => tab.id === this.state().selected());
    const next =
      event.key === 'ArrowRight'
        ? (current + 1) % tabs.length
        : event.key === 'ArrowLeft'
          ? (current - 1 + tabs.length) % tabs.length
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? tabs.length - 1
              : -1;
    if (next < 0) return;
    event.preventDefault();
    this.state().selected.set(tabs[next].id);
    this.buttons()[next]?.nativeElement.focus();
  }
}

/** A tab's panel. Before hydration it has no role and is always shown. */
@Directive({
  selector: '[plLandingTabPanel]',
  host: {
    '[id]': 'tabs().panelId(plLandingTabPanel())',
    '[attr.role]': "tabs().ready() ? 'tabpanel' : null",
    '[attr.aria-labelledby]': 'tabs().ready() ? tabs().tabId(plLandingTabPanel()) : null',
    '[attr.tabindex]': 'tabs().ready() ? 0 : null',
    '[hidden]': 'tabs().ready() && tabs().selected() !== plLandingTabPanel()',
  },
})
export class LandingTabPanel {
  readonly plLandingTabPanel = input.required<string>();
  readonly tabs = input.required<LandingTabsState>();
}
