import { ChangeDetectionStrategy, Component } from '@angular/core';
import { LandingChat } from './landing-chat';
import { LANDING_TEXTS } from './landing.texts';
import { LandingTablist, LandingTabPanel, LandingTabsState } from './landing-tabs';

const HEADING = 'm-0 font-bold leading-[0.95] tracking-[-0.05em]';

/** Color of each sample movement's note and amount. */
const NOTE_TONES = {
  categorized: 'font-bold text-brand-strong',
  income: 'font-bold text-brand-strong',
  pending: 'rounded-full border-2 border-ink bg-pending px-2 py-0.5 font-semibold',
  transfer: 'rounded-full border-2 border-ink bg-transfer-soft px-2 py-0.5 font-semibold',
} as const;

/**
 * LAN-04: "Conectá platin con lo que ya usás.", a full-width band with two tabs: Telegram ·
 * WhatsApp (the LAN-03 chat) and Mercado Pago. No Telegram, WhatsApp or Mercado Pago logos.
 */
@Component({
  selector: 'pl-landing-integrations',
  imports: [LandingChat, LandingTablist, LandingTabPanel],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <section
      id="integraciones"
      aria-labelledby="integraciones-titulo"
      class="mt-20 scroll-mt-4 border-y-2 border-ink bg-canvas px-4 py-14 sm:mt-30 sm:px-6 sm:py-22"
    >
      <div class="mx-auto flex max-w-[1192px] flex-col gap-12">
        <div class="flex flex-wrap items-end justify-between gap-6">
          <h2
            id="integraciones-titulo"
            [class]="heading + ' max-w-[640px] text-[clamp(38px,5vw,64px)]'"
          >
            {{ t.title }}
          </h2>
          <pl-landing-tablist [state]="tabs" />
        </div>

        <div [plLandingTabPanel]="'chat'" [tabs]="tabs" class="rounded-[28px]">
          <pl-landing-chat />
        </div>

        <div
          [plLandingTabPanel]="'mercado-pago'"
          [tabs]="tabs"
          class="flex flex-wrap items-center gap-10 rounded-[28px] sm:gap-14"
        >
          <div class="flex flex-[1_1_420px] flex-col gap-5.5">
            <span
              class="self-start rounded-full border-2 border-ink bg-pending px-3 py-1 text-sm font-extrabold"
              >{{ mp.badge }}</span
            >
            <h3 [class]="heading + ' text-[clamp(32px,4vw,48px)]'">{{ mp.title }}</h3>
            <p class="m-0 max-w-[480px] text-lg leading-normal sm:text-[19px]">{{ mp.body }}</p>
            <ol class="m-0 flex list-none flex-col gap-2.5 p-0 text-[17px]">
              @for (step of mp.steps; track $index) {
                <li class="flex items-baseline gap-3">
                  <span class="font-amount font-bold">{{ $index + 1 }}</span>
                  {{ step }}
                </li>
              }
            </ol>
          </div>

          <div
            class="mx-auto flex min-w-0 max-w-[460px] flex-[1_1_380px] flex-col overflow-hidden rounded-[28px] border-2 border-ink bg-surface"
          >
            <div
              class="flex flex-wrap items-center justify-between gap-2 border-b-2 border-ink px-5 py-4"
            >
              <strong>{{ mp.listTitle }}</strong>
              <span class="flex items-center gap-1.5 text-[13px] font-bold text-brand-strong">
                <span class="size-2 rounded-full bg-brand" aria-hidden="true"></span>
                {{ mp.connected }}
              </span>
            </div>
            <ul class="m-0 flex list-none flex-col p-0" [attr.aria-label]="mp.listLabel">
              @for (row of mp.rows; track row.title; let last = $last) {
                <li
                  class="flex items-center justify-between gap-3 border-line px-5 py-3.5"
                  [class.border-b]="!last"
                  [class.bg-pending-soft]="row.kind === 'pending'"
                >
                  <span class="flex min-w-0 flex-col">
                    <strong class="text-[15px]">{{ row.title }}</strong>
                    <span
                      class="text-[13px]"
                      [class]="row.kind === 'pending' ? 'text-pending-ink' : 'text-muted'"
                      >{{ row.detail }}</span
                    >
                  </span>
                  <span class="flex shrink-0 flex-col items-end gap-1 text-right">
                    <span
                      class="font-amount text-[15px]"
                      [class.text-brand-strong]="row.kind === 'income'"
                      >{{ row.amount }}</span
                    >
                    <span class="text-xs" [class]="noteTones[row.kind]">{{ row.note }}</span>
                  </span>
                </li>
              }
            </ul>
          </div>
        </div>
      </div>
    </section>
  `,
})
export class LandingIntegrations {
  protected readonly t = LANDING_TEXTS.integrations;
  protected readonly mp = LANDING_TEXTS.mercadoPago;
  protected readonly heading = HEADING;
  protected readonly noteTones = NOTE_TONES;
  protected readonly tabs = new LandingTabsState('integraciones', this.t.tabsLabel, this.t.tabs);
}
