import { ChangeDetectionStrategy, Component } from '@angular/core';
import { LANDING_TEXTS } from './landing.texts';

const HEADING = 'm-0 font-bold leading-[0.95] tracking-[-0.05em]';

/** Circumference of the donut's ring (r = 60). */
const RING = 2 * Math.PI * 60;

/** Share of each row of the sample portfolio, in order, with its color. */
const SLICES = [
  { share: 0.38, stroke: 'stroke-brand', dot: 'bg-brand' },
  { share: 0.27, stroke: 'stroke-card', dot: 'bg-card' },
  { share: 0.2, stroke: 'stroke-pending', dot: 'bg-pending' },
  { share: 0.15, stroke: 'stroke-savings', dot: 'bg-savings' },
] as const;

/**
 * LAN-04: "Tus inversiones, con el precio de hoy." A sample portfolio with its donut (an image
 * with the shares as its label) and one row per kind. It describes, never suggests what to buy.
 */
@Component({
  selector: 'pl-landing-investments',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <section
      id="inversiones"
      aria-labelledby="inversiones-titulo"
      class="mx-auto grid max-w-[1240px] scroll-mt-4 items-center gap-8 px-4 pt-20 sm:px-6 sm:pt-30 md:grid-cols-2 md:gap-14"
    >
      <div class="flex flex-col gap-5">
        <span
          class="self-start rounded-full border-2 border-ink bg-card-soft px-3 py-1 text-sm font-bold"
          >{{ t.badge }}</span
        >
        <h2 id="inversiones-titulo" [class]="heading + ' text-[clamp(38px,5vw,64px)]'">
          {{ t.title }}
        </h2>
        <p class="m-0 max-w-[480px] text-lg leading-normal">{{ t.body }}</p>
        <ul class="m-0 flex list-none flex-wrap gap-2 p-0" [attr.aria-label]="t.kindsLabel">
          @for (kind of t.kinds; track kind) {
            <li class="rounded-full border-2 border-ink px-3 py-1 text-sm font-semibold">
              {{ kind }}
            </li>
          }
        </ul>
      </div>

      <div class="flex flex-col gap-6 rounded-[28px] bg-canvas p-5 sm:p-8">
        <div class="flex items-center gap-5 sm:gap-7">
          <svg
            class="w-[110px] shrink-0 sm:w-[150px]"
            viewBox="0 0 150 150"
            role="img"
            [attr.aria-label]="t.donutAria"
          >
            <g transform="rotate(-90 75 75)" fill="none" stroke-width="22">
              @for (slice of slices; track $index) {
                <circle
                  cx="75"
                  cy="75"
                  r="60"
                  [class]="slice.stroke"
                  [attr.stroke-dasharray]="slice.length + ' ' + ring"
                  [attr.stroke-dashoffset]="slice.offset"
                />
              }
            </g>
            <circle cx="75" cy="75" r="71" fill="none" class="stroke-ink" stroke-width="1.5" />
            <circle cx="75" cy="75" r="49" fill="none" class="stroke-ink" stroke-width="1.5" />
          </svg>
          <div class="flex min-w-0 flex-col gap-1">
            <span class="text-sm text-muted">{{ t.totalLabel }}</span>
            <span class="font-amount text-[clamp(26px,3vw,36px)] font-medium">{{ t.total }}</span>
            <span class="text-sm">{{ t.where }}</span>
          </div>
        </div>
        <ul class="m-0 flex list-none flex-col gap-2 p-0">
          @for (row of t.rows; track row.title; let i = $index) {
            <li
              class="flex items-center gap-3 rounded-[14px] border-2 border-ink bg-surface px-3.5 py-3"
            >
              <span
                class="size-3 shrink-0 rounded-full border-2 border-ink"
                [class]="slices[i].dot"
                aria-hidden="true"
              ></span>
              <span class="flex min-w-0 flex-1 flex-col">
                <strong class="text-[15px]">{{ row.title }}</strong>
                <span class="text-[13px] text-muted">{{ row.detail }}</span>
              </span>
              <span class="flex flex-col items-end text-right">
                <span class="font-amount text-[15px]">{{ row.amount }}</span>
                <span class="text-xs text-muted">{{ row.note }}</span>
              </span>
            </li>
          }
        </ul>
      </div>
    </section>
  `,
})
export class LandingInvestments {
  protected readonly t = LANDING_TEXTS.investments;
  protected readonly heading = HEADING;
  protected readonly ring = RING.toFixed(1);
  /** Each slice drawn as a dash of the ring, starting where the previous one ends. */
  protected readonly slices = SLICES.map((slice, i) => ({
    ...slice,
    length: (slice.share * RING).toFixed(1),
    offset: (-SLICES.slice(0, i).reduce((sum, s) => sum + s.share, 0) * RING).toFixed(1),
  }));
}
