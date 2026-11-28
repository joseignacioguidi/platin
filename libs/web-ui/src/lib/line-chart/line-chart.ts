import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { Currency, toDecimal } from '@platin/domain';
import { PlChartPoint } from '../chart-tooltip/chart-tooltip';
import { HideAmounts } from '../money/hide-amounts';
import { moneyText } from '../money/money';

/** One point of the chart: a period with its value and, optionally, a second series. */
export interface PlLinePoint {
  /** Under the axis ("nov"). */
  short: string;
  /** In the tooltip and for screen readers ("Noviembre 2026"). */
  name: string;
  /** Decimal string. */
  value: string;
  /** The dashed series (what was invested), decimal string. */
  secondary?: string | null;
}

const WIDTH = 320;
const HEIGHT = 120;
const PAD = 6;

/**
 * INV-17: a line of up to 13 points (a value month by month) with an optional dashed second
 * series. Each point is a focusable spot with a tooltip that reads both values (DAS-06), so the
 * chart reads without a pointer. Amounts respect "ocultar montos".
 */
@Component({
  selector: 'pl-line-chart',
  imports: [PlChartPoint],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <div class="relative h-32" role="group" [attr.aria-label]="ariaLabel()">
      <svg
        [attr.viewBox]="'0 0 ' + width + ' ' + height"
        preserveAspectRatio="none"
        class="absolute inset-0 size-full overflow-visible"
        aria-hidden="true"
      >
        <path [attr.d]="area()" class="fill-brand-soft" stroke="none" />
        @if (secondaryPath()) {
          <path
            [attr.d]="secondaryPath()"
            fill="none"
            class="stroke-muted"
            stroke-width="1.5"
            stroke-dasharray="4 4"
            vector-effect="non-scaling-stroke"
          />
        }
        <path
          [attr.d]="path()"
          fill="none"
          class="stroke-brand"
          stroke-width="2.5"
          stroke-linejoin="round"
          vector-effect="non-scaling-stroke"
        />
      </svg>
      @for (point of plotted(); track point.name; let last = $last) {
        <div
          class="absolute flex size-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full"
          [style.left.%]="point.left"
          [style.top.%]="point.top"
          [plChartPoint]="point.name"
          [value]="point.text"
        >
          <span
            class="rounded-full border-2 border-surface"
            [class]="last ? 'size-3 bg-brand' : 'size-2 bg-brand'"
          ></span>
        </div>
      }
    </div>
    <div class="mt-1 flex justify-between text-xs text-muted" aria-hidden="true">
      @for (point of plotted(); track point.name; let i = $index) {
        <span class="w-0 flex-1 text-center" [class.invisible]="!showTick(i)">{{
          point.short
        }}</span>
      }
    </div>
  `,
})
export class PlLineChart {
  readonly points = input.required<readonly PlLinePoint[]>();
  readonly currency = input<Currency>('ARS');
  /** What the line is ("Valor") and the dashed one ("Invertido"), for tooltips. */
  readonly valueLabel = input('Valor');
  readonly secondaryLabel = input('Invertido');
  /** The group's label for screen readers. */
  readonly label = input('');

  private readonly hideAmounts = inject(HideAmounts);
  protected readonly width = WIDTH;
  protected readonly height = HEIGHT;

  /** Numbers only for the geometry; the amounts stay strings. */
  private readonly scale = computed(() => {
    const all = this.points().flatMap((p) => [
      toDecimal(p.value).toNumber(),
      ...(p.secondary ? [toDecimal(p.secondary).toNumber()] : []),
    ]);
    const max = Math.max(...all, 1);
    const min = Math.min(...all, 0);
    return { max, min: min > 0 ? 0 : min };
  });

  private xy(index: number, raw: string): { x: number; y: number } {
    const count = this.points().length;
    const { max, min } = this.scale();
    const x = count <= 1 ? WIDTH / 2 : (index / (count - 1)) * WIDTH;
    const ratio = (toDecimal(raw).toNumber() - min) / (max - min || 1);
    return { x, y: PAD + (1 - ratio) * (HEIGHT - 2 * PAD) };
  }

  private line(values: readonly (string | null | undefined)[]): string {
    return values
      .map((value, i) => (value == null ? null : this.xy(i, value)))
      .filter((p): p is { x: number; y: number } => p !== null)
      .map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
      .join(' ');
  }

  protected readonly path = computed(() => this.line(this.points().map((p) => p.value)));
  protected readonly area = computed(() => {
    const path = this.path();
    if (!path) return '';
    const last = this.xy(this.points().length - 1, this.points().at(-1)?.value ?? '0');
    const first = this.xy(0, this.points()[0].value);
    return `${path} L${last.x.toFixed(1)} ${HEIGHT} L${first.x.toFixed(1)} ${HEIGHT} Z`;
  });
  protected readonly secondaryPath = computed(() =>
    this.points().some((p) => p.secondary) ? this.line(this.points().map((p) => p.secondary)) : '',
  );

  protected readonly plotted = computed(() => {
    const hidden = this.hideAmounts.hidden();
    return this.points().map((point, i) => {
      const { x, y } = this.xy(i, point.value);
      const value = `${this.valueLabel()} ${moneyText(point.value, this.currency(), hidden)}`;
      const secondary = point.secondary
        ? ` · ${this.secondaryLabel()} ${moneyText(point.secondary, this.currency(), hidden)}`
        : '';
      return {
        name: point.name,
        short: point.short,
        left: (x / WIDTH) * 100,
        top: (y / HEIGHT) * 100,
        text: value + secondary,
      };
    });
  });

  /** With many points, every other month label (the last one always). */
  protected showTick(index: number): boolean {
    const count = this.points().length;
    return count <= 7 || index === count - 1 || (count - 1 - index) % 2 === 0;
  }

  protected readonly ariaLabel = computed(() => this.label());
}
