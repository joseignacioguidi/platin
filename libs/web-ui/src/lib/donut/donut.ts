import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { Currency, Decimal, toDecimal } from '@platin/domain';
import { PlChartPoint } from '../chart-tooltip/chart-tooltip';
import { PlMoney } from '../money/money';
import { PL_STACK_TONE_BG, PlStackSegment, PlStackTone } from '../stacked-bar/stacked-bar';

/** Stroke class of each tone (literal, so Tailwind generates them). */
export const PL_STACK_TONE_STROKE: Record<PlStackTone, string> = {
  expense: 'stroke-expense',
  card: 'stroke-card',
  brand: 'stroke-brand',
  pending: 'stroke-pending',
  transfer: 'stroke-transfer',
  savings: 'stroke-savings',
  muted: 'stroke-muted',
  ink: 'stroke-ink',
};

const SIZE = 160;
const STROKE = 22;
const RADIUS = (SIZE - STROKE) / 2;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
/** A small gap between segments, in px of the ring. */
const GAP = 2;

/** "42,3 %": one decimal, es-AR. Display only. */
export function formatPercent(part: Decimal, total: Decimal): string {
  const percent = total.isZero() ? new Decimal(0) : part.dividedBy(total).times(100);
  return `${percent.toDecimalPlaces(1, Decimal.ROUND_HALF_UP).toFixed(1).replace('.', ',')} %`;
}

/**
 * INV-17: a ring split by value (the composition of a portfolio), with the total in the middle
 * and a legend with each part's percentage. Each segment is focusable and shows its exact amount
 * (DAS-06); the legend reads the same without a pointer. Percentages have one decimal and may not
 * add up to exactly 100. `selectable` turns the legend into buttons and the ring into targets
 * that emit the segment's key (issue #28: tapping a type filters the positions).
 */
@Component({
  selector: 'pl-donut',
  imports: [PlChartPoint, PlMoney],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col items-center gap-4 sm:flex-row sm:items-center sm:gap-6' },
  template: `
    <div class="relative size-40 shrink-0">
      <svg
        [attr.viewBox]="'0 0 ' + size + ' ' + size"
        class="size-40 -rotate-90"
        role="group"
        [attr.aria-label]="label()"
      >
        <circle
          [attr.cx]="size / 2"
          [attr.cy]="size / 2"
          [attr.r]="radius"
          fill="none"
          class="stroke-field"
          [attr.stroke-width]="stroke"
        />
        @for (part of parts(); track part.label) {
          <circle
            [attr.cx]="size / 2"
            [attr.cy]="size / 2"
            [attr.r]="radius"
            fill="none"
            [class]="part.stroke"
            [attr.stroke-width]="stroke"
            [attr.stroke-dasharray]="part.dash + ' ' + circumference"
            [attr.stroke-dashoffset]="-part.offset"
            [class.opacity-30]="dimmed(part.key)"
            [class.cursor-pointer]="selectable()"
            (click)="pick(part.key)"
            [plChartPoint]="part.label + ' · ' + part.percent"
            [amount]="part.amount"
            [currency]="currency()"
          />
        }
      </svg>
      <div
        class="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-6 text-center"
      >
        @if (centerLabel()) {
          <span class="text-xs text-muted">{{ centerLabel() }}</span>
        }
        <pl-money
          class="text-[15px] font-semibold"
          [amount]="total()"
          [currency]="currency()"
          [decimals]="false"
        />
      </div>
    </div>
    <ul class="flex w-full min-w-0 flex-col gap-1">
      @for (part of parts(); track part.label) {
        @if (selectable()) {
          <li>
            <button
              type="button"
              class="flex min-h-11 w-full items-center gap-2 rounded-xl px-2 text-left text-[15px] hover:bg-field"
              [class.bg-field]="selected() === part.key"
              [class.font-semibold]="selected() === part.key"
              [attr.aria-pressed]="selected() === part.key"
              (click)="pick(part.key)"
            >
              <span
                class="size-2.5 shrink-0 rounded-full"
                [class]="part.bg"
                [class.opacity-30]="dimmed(part.key)"
                aria-hidden="true"
              ></span>
              <span class="min-w-0 flex-1 truncate">{{ part.label }}</span>
              <span class="font-amount shrink-0 text-muted">{{ part.percent }}</span>
            </button>
          </li>
        } @else {
          <li class="flex min-h-8 items-center gap-2 text-[15px]">
            <span
              class="size-2.5 shrink-0 rounded-full"
              [class]="part.bg"
              aria-hidden="true"
            ></span>
            <span class="min-w-0 flex-1 truncate">{{ part.label }}</span>
            <span class="font-amount shrink-0 text-muted">{{ part.percent }}</span>
          </li>
        }
      }
    </ul>
  `,
})
export class PlDonut {
  readonly segments = input.required<readonly PlStackSegment[]>();
  readonly currency = input<Currency>('ARS');
  /** Small text above the total ("Total"). */
  readonly centerLabel = input('');
  /** The legend and the ring pick a segment (`segmentSelect` emits its key, or its label). */
  readonly selectable = input(false);
  /** The key of the picked segment: the others are dimmed. */
  readonly selected = input<string | null>(null);
  readonly segmentSelect = output<string>();

  protected readonly size = SIZE;
  protected readonly stroke = STROKE;
  protected readonly radius = RADIUS;
  protected readonly circumference = CIRCUMFERENCE;

  private readonly values = computed(() =>
    this.segments().map((s) => Decimal.max(toDecimal(s.amount), 0)),
  );
  private readonly sum = computed(() => this.values().reduce((a, v) => a.plus(v), new Decimal(0)));
  protected readonly total = computed(() => this.sum().toFixed(2));

  protected readonly parts = computed(() => {
    const total = this.sum();
    let offset = 0;
    return this.segments()
      .map((segment, i) => ({ segment, value: this.values()[i] }))
      .filter(({ value }) => value.greaterThan(0))
      .map(({ segment, value }) => {
        // Geometry only: the ring length of the part, never an amount.
        const length = total.isZero() ? 0 : value.dividedBy(total).toNumber() * CIRCUMFERENCE;
        const part = {
          key: segment.key ?? segment.label,
          label: segment.label,
          amount: segment.amount,
          percent: formatPercent(value, total),
          stroke: PL_STACK_TONE_STROKE[segment.tone],
          bg: PL_STACK_TONE_BG[segment.tone],
          dash: Math.max(length - GAP, 0.5),
          offset,
        };
        offset += length;
        return part;
      });
  });

  protected dimmed(key: string): boolean {
    const selected = this.selected();
    return selected !== null && selected !== key;
  }

  protected pick(key: string): void {
    if (this.selectable()) this.segmentSelect.emit(key);
  }

  protected readonly label = computed(() =>
    this.parts()
      .map((part) => `${part.label} ${part.percent}`)
      .join(', '),
  );
}
