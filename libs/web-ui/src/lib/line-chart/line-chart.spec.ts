import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { HideAmounts } from '../money/hide-amounts';
import { PlLinePoint, PlLineChart } from './line-chart';

@Component({
  imports: [PlLineChart],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<pl-line-chart [points]="points()" label="Evolución de la cartera" />`,
})
class Host {
  readonly points = signal<PlLinePoint[]>([
    { short: 'sep', name: 'Septiembre 2026', value: '1000000.00', secondary: '1000000.00' },
    { short: 'oct', name: 'Octubre 2026', value: '2050000.00', secondary: '1950000.00' },
    { short: 'nov', name: 'Noviembre 2026', value: '2100000.00', secondary: '2000000.00' },
  ]);
}

describe('pl-line-chart (INV-17)', () => {
  beforeEach(() => localStorage.clear());

  async function render() {
    const fixture = TestBed.createComponent(Host);
    await fixture.whenStable();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }

  it('each point is focusable and reads its value and what was invested', async () => {
    const { el } = await render();
    const points = [...el.querySelectorAll<HTMLElement>('[tabindex="0"]')];
    expect(points).toHaveLength(3);
    expect(points[1].getAttribute('aria-label')).toBe(
      'Octubre 2026: Valor $ 2.050.000 · Invertido $ 1.950.000',
    );
    // 44 px targets.
    expect(points[0].className).toContain('size-11');
  });

  it('draws the value line and the dashed invested one, highest point at the top', async () => {
    const { el } = await render();
    const paths = [...el.querySelectorAll('path')];
    expect(paths.some((p) => p.getAttribute('stroke-dasharray') === '4 4')).toBe(true);
    const points = [...el.querySelectorAll<HTMLElement>('[tabindex="0"]')];
    const top = (p: HTMLElement) => Number.parseFloat(p.style.top);
    expect(top(points[2])).toBeLessThan(top(points[0]));
    expect(points[0].style.left).toBe('0%');
    expect(points[2].style.left).toBe('100%');
  });

  it('hides the amounts with "ocultar montos"', async () => {
    TestBed.inject(HideAmounts).toggle();
    const { el } = await render();
    const label = el.querySelector('[tabindex="0"]')?.getAttribute('aria-label');
    expect(label).toContain('•••••');
    expect(label).not.toContain('1.000.000');
  });
});
