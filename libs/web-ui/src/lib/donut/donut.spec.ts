import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Decimal } from '@platin/domain';
import type { PlStackSegment } from '../stacked-bar/stacked-bar';
import { formatPercent, PlDonut } from './donut';

@Component({
  imports: [PlDonut],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<pl-donut [segments]="segments()" centerLabel="Total" />`,
})
class Host {
  readonly segments = signal<PlStackSegment[]>([
    { label: 'FCI', amount: '1200000.00', tone: 'savings' },
    { label: 'CEDEARs', amount: '1285200.00', tone: 'transfer' },
    { label: 'Bonos', amount: '595320.00', tone: 'ink' },
    { label: 'Otro', amount: '0', tone: 'expense' },
  ]);
}

describe('pl-donut (INV-17)', () => {
  beforeEach(() => localStorage.clear());

  async function render() {
    const fixture = TestBed.createComponent(Host);
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  }

  it('percentages have one decimal', () => {
    expect(formatPercent(new Decimal('1285200'), new Decimal('3080520'))).toBe('41,7 %');
    expect(formatPercent(new Decimal('1'), new Decimal('0'))).toBe('0,0 %');
  });

  it('draws one focusable segment per part with a value, labelled with name and percentage', async () => {
    const el = await render();
    const segments = [...el.querySelectorAll<SVGCircleElement>('circle[tabindex]')];
    expect(segments).toHaveLength(3);
    expect(segments[0].getAttribute('aria-label')).toContain('FCI · 39,0 %');
    expect(segments.map((s) => s.classList.contains('stroke-savings'))).toEqual([
      true,
      false,
      false,
    ]);
    expect(segments[2].classList.contains('stroke-ink')).toBe(true);
  });

  it('the legend reads every part with its percentage, and the total sits in the middle', async () => {
    const el = await render();
    const legend = [...el.querySelectorAll('li')].map((li) =>
      [...li.querySelectorAll('span')]
        .map((span) => span.textContent?.trim())
        .filter(Boolean)
        .join(' '),
    );
    expect(legend).toEqual(['FCI 39,0 %', 'CEDEARs 41,7 %', 'Bonos 19,3 %']);
    expect(el.querySelector('svg')?.getAttribute('aria-label')).toBe(
      'FCI 39,0 %, CEDEARs 41,7 %, Bonos 19,3 %',
    );
    expect(el.textContent).toContain('Total');
    expect(el.textContent).toContain('3.080.520');
  });
});
