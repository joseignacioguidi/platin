import { ChangeDetectionStrategy, Component, ElementRef, viewChild } from '@angular/core';
import { LucideCheck, LucideFileText } from '@lucide/angular';
import { LANDING_TEXTS } from './landing.texts';
import { MESSAGE_STAGGER_MS, messageReveal, REVEAL_STYLES } from './landing-reveal';
import { LandingTablist, LandingTabPanel, LandingTabsState } from './landing-tabs';

const HEADING = 'm-0 font-bold leading-[0.95] tracking-[-0.05em]';
const MY_MESSAGE =
  'max-w-[85%] self-end rounded-[16px_16px_4px_16px] bg-ink px-4 py-2.5 text-[15px] text-on-ink';
const SAMPLE_BUTTON =
  'inline-flex min-h-11 items-center rounded-full border-2 border-ink px-4 text-[15px] font-semibold';
const STATUS_CHIP =
  'inline-flex items-center rounded-full border-2 border-ink px-2.5 py-0.5 text-xs font-semibold';
const STATUS_TONES = { loaded: 'bg-surface', new: 'bg-brand', adjustment: 'bg-pending-soft' };
const TABLE_ROW =
  'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4 py-2.5 sm:grid-cols-[minmax(0,1fr)_140px_150px]';

/**
 * LAN-04: the agent, a dark block with two tabs of sample conversations (Cargar and Importar
 * resumen). Each conversation is drawn (hidden from screen readers, which read its summary) and
 * its messages come in the first time its tab is seen. The proposal and the statement table are
 * samples: their checkboxes and buttons are drawings, not controls.
 */
@Component({
  selector: 'pl-landing-agent',
  imports: [LandingTablist, LandingTabPanel, LucideCheck, LucideFileText],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  styles: REVEAL_STYLES,
  template: `
    <section
      id="agente"
      aria-labelledby="agente-titulo"
      class="mx-auto max-w-[1240px] scroll-mt-4 px-4 pt-20 sm:px-6 sm:pt-30"
    >
      <div class="rounded-[32px] bg-ink p-6 text-on-ink sm:p-14">
        <div class="flex flex-wrap items-end justify-between gap-8">
          <div class="flex max-w-[560px] flex-col gap-5">
            <span
              class="self-start rounded-full border-2 border-brand bg-brand px-3 py-1 text-sm font-bold text-ink"
              >{{ t.badge }}</span
            >
            <h2 id="agente-titulo" [class]="heading + ' text-[clamp(36px,5vw,64px)]'">
              {{ t.title }}
            </h2>
            <p class="m-0 text-lg leading-normal opacity-80">{{ t.body }}</p>
          </div>
          <pl-landing-tablist [state]="tabs" variant="dark" />
        </div>

        <div
          class="mt-10 flex min-h-[330px] flex-col gap-10 rounded-[22px] bg-surface p-4 text-ink sm:p-7"
        >
          <div [plLandingTabPanel]="'cargar'" [tabs]="tabs" class="rounded-[14px]">
            <p class="sr-only">{{ t.load.summary }}</p>
            <div #load class="flex flex-col gap-3.5" aria-hidden="true">
              <div
                [class]="myMessage"
                [class.msg-waiting]="loadReveal() === 'waiting'"
                [class.msg-in]="loadReveal() === 'in'"
              >
                {{ t.load.message }}
              </div>
              <p
                class="m-0 text-[15px]"
                [class.msg-waiting]="loadReveal() === 'waiting'"
                [class.msg-in]="loadReveal() === 'in'"
                [style.animation-delay.ms]="loadReveal() === 'in' ? stagger : null"
              >
                {{ t.load.reply }}
              </p>
              <div
                class="max-w-[560px] rounded-[14px] border-2 border-ink p-4 sm:p-4.5"
                [class.msg-waiting]="loadReveal() === 'waiting'"
                [class.msg-in]="loadReveal() === 'in'"
                [style.animation-delay.ms]="loadReveal() === 'in' ? 2 * stagger : null"
              >
                <p class="m-0 text-xs font-bold uppercase tracking-[0.04em] text-muted">
                  {{ t.load.proposal }}
                </p>
                @for (item of t.load.items; track item.title; let last = $last) {
                  <div class="flex items-start gap-3 border-line py-3" [class.border-b]="!last">
                    <span
                      class="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-[5px] border-2 border-ink bg-brand"
                    >
                      <svg lucideCheck [size]="14" [strokeWidth]="3"></svg>
                    </span>
                    <span class="flex flex-1 flex-col">
                      <strong class="text-[15px]">{{ item.title }}</strong>
                      <span class="text-sm text-muted">{{ item.detail }}</span>
                    </span>
                    <span class="font-amount text-[15px]">{{ item.amount }}</span>
                  </div>
                }
                <div class="mt-2 flex flex-wrap gap-2">
                  @for (button of t.load.buttons; track button; let first = $first) {
                    <span [class]="sampleButton + (first ? ' bg-brand' : ' bg-surface')">{{
                      button
                    }}</span>
                  }
                </div>
              </div>
            </div>
          </div>

          <div [plLandingTabPanel]="'importar'" [tabs]="tabs" class="rounded-[14px]">
            <p class="sr-only">{{ t.import.summary }}</p>
            <div #import class="flex flex-col gap-3.5" aria-hidden="true">
              <div
                [class]="myMessage + ' flex items-center gap-2.5'"
                [class.msg-waiting]="importReveal() === 'waiting'"
                [class.msg-in]="importReveal() === 'in'"
              >
                <svg lucideFileText [size]="18"></svg>
                <span class="font-amount">{{ t.import.file }}</span>
              </div>
              <p
                class="m-0 text-[15px]"
                [class.msg-waiting]="importReveal() === 'waiting'"
                [class.msg-in]="importReveal() === 'in'"
                [style.animation-delay.ms]="importReveal() === 'in' ? stagger : null"
              >
                {{ t.import.reply }}
              </p>
              <div
                class="flex flex-col gap-3.5"
                [class.msg-waiting]="importReveal() === 'waiting'"
                [class.msg-in]="importReveal() === 'in'"
                [style.animation-delay.ms]="importReveal() === 'in' ? 2 * stagger : null"
              >
                <div class="overflow-hidden rounded-[14px] border-2 border-ink">
                  <div [class]="tableRow + ' border-b-2 border-ink text-[13px] text-muted'">
                    <span class="sm:hidden">{{ t.import.headLineShort }}</span>
                    <span class="hidden sm:inline">{{ t.import.headLine }}</span>
                    <span class="text-right">{{ t.import.headAmount }}</span>
                    <span class="hidden sm:inline">{{ t.import.headStatus }}</span>
                  </div>
                  @for (row of t.import.rows; track row.line; let last = $last) {
                    <div [class]="tableRow + ' border-line text-[15px]'" [class.border-b]="!last">
                      <span class="flex flex-col items-start gap-1">
                        {{ row.line }}
                        <span [class]="statusChip(row.status) + ' sm:hidden'">{{
                          t.import.statuses[row.status]
                        }}</span>
                      </span>
                      <span class="text-right font-amount">{{ row.amount }}</span>
                      <span class="hidden sm:block">
                        <span [class]="statusChip(row.status)">{{
                          t.import.statuses[row.status]
                        }}</span>
                      </span>
                    </div>
                  }
                </div>
                <div class="flex flex-wrap gap-2">
                  @for (button of t.import.buttons; track button; let first = $first) {
                    <span [class]="sampleButton + (first ? ' bg-brand' : ' bg-surface')">{{
                      button
                    }}</span>
                  }
                </div>
              </div>
            </div>
          </div>
        </div>
        <p class="m-0 mt-5 text-[15px] opacity-70">{{ t.footnote }}</p>
      </div>
    </section>
  `,
})
export class LandingAgent {
  protected readonly t = LANDING_TEXTS.agent;
  protected readonly heading = HEADING;
  protected readonly myMessage = MY_MESSAGE;
  protected readonly sampleButton = SAMPLE_BUTTON;
  protected readonly tableRow = TABLE_ROW;
  protected readonly stagger = MESSAGE_STAGGER_MS;
  protected readonly tabs = new LandingTabsState('agente', this.t.tabsLabel, this.t.tabs);
  private readonly load = viewChild.required<ElementRef<HTMLElement>>('load');
  private readonly import = viewChild.required<ElementRef<HTMLElement>>('import');
  protected readonly loadReveal = messageReveal(() => this.load().nativeElement);
  protected readonly importReveal = messageReveal(() => this.import().nativeElement);

  protected statusChip(status: keyof typeof STATUS_TONES): string {
    return `${STATUS_CHIP} ${STATUS_TONES[status]}`;
  }
}
