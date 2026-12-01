import { TestBed } from '@angular/core/testing';
import { LandingAgent } from './landing-agent';

type ObserverCallback = (entries: Partial<IntersectionObserverEntry>[]) => void;

describe('LandingAgent (LAN-04)', () => {
  const callbacks: { target: Element; callback: ObserverCallback }[] = [];

  beforeEach(() => {
    callbacks.length = 0;
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(private readonly cb: ObserverCallback) {}
        observe = (target: Element) => callbacks.push({ target, callback: this.cb });
        disconnect = vi.fn();
      },
    );
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    vi.stubGlobal('innerHeight', 800);
    // Below the fold; the hidden tab panel has no boxes.
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      top: 2000,
    } as DOMRect);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function render() {
    const fixture = TestBed.createComponent(LandingAgent);
    await fixture.whenStable();
    const host = fixture.nativeElement as HTMLElement;
    const panel = (id: string) => host.querySelector<HTMLElement>(`#agente-panel-${id}`);
    return { fixture, host, panel };
  }

  it('has the two tabs, Cargar first', async () => {
    const { host, panel } = await render();
    const tabs = [...host.querySelectorAll('[role="tab"]')];
    expect(tabs.map((tab) => tab.textContent?.trim())).toEqual(['Cargar', 'Importar resumen']);
    expect(host.querySelector('[role="tablist"]')?.getAttribute('aria-label')).toBe(
      'Qué hace el agente',
    );
    expect(panel('cargar')?.hidden).toBe(false);
    expect(panel('importar')?.hidden).toBe(true);
  });

  it('draws each conversation for the eyes and summarizes it for screen readers', async () => {
    const { panel } = await render();
    for (const id of ['cargar', 'importar']) {
      const drawn = panel(id)?.querySelector('[aria-hidden="true"]');
      expect(drawn).not.toBeNull();
      expect(panel(id)?.querySelector('.sr-only')?.textContent?.length).toBeGreaterThan(40);
      // Sample checkboxes and buttons are drawings, not controls.
      expect(panel(id)?.querySelector('button, input')).toBeNull();
    }
    expect(panel('cargar')?.textContent).toContain('pagué 3500 de café y 12000 de nafta con la visa');
    expect(panel('importar')?.textContent).toContain('Ajuste al cerrar');
  });

  it('never shows a sample date that can go stale', async () => {
    const { host } = await render();
    expect(host.textContent).not.toMatch(/\d{1,2}\/\d{1,2}/);
  });

  it('plays the messages of each tab the first time it is seen', async () => {
    const { fixture, panel } = await render();
    const load = panel('cargar')?.querySelector('[aria-hidden="true"]');
    const imported = panel('importar')?.querySelector('[aria-hidden="true"]');
    expect(load?.firstElementChild?.classList.contains('msg-waiting')).toBe(true);
    expect(imported?.firstElementChild?.classList.contains('msg-waiting')).toBe(true);

    callbacks.find((c) => c.target === imported)?.callback([{ isIntersecting: true }]);
    await fixture.whenStable();
    expect(imported?.firstElementChild?.classList.contains('msg-in')).toBe(true);
    expect(load?.firstElementChild?.classList.contains('msg-waiting')).toBe(true);
  });
});
