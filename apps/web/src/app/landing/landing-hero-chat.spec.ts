import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { LandingHeroChat } from './landing-hero-chat';

describe('LandingHeroChat (LAN-04)', () => {
  async function render() {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(LandingHeroChat);
    await fixture.whenStable();
    const host = fixture.nativeElement as HTMLElement;
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    const field = host.querySelector<HTMLAnchorElement>('a[href="/registro"]');
    return { host, field, navigate };
  }

  function type(element: HTMLElement, key: string, init: KeyboardEventInit = {}): KeyboardEvent {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
    element.dispatchEvent(event);
    return event;
  }

  it('shows the sample question and its answer', async () => {
    const { host } = await render();
    expect(host.textContent).toContain('¿Me alcanza para pagar todo este mes?');
    expect(host.textContent).toContain(
      'Casi. Mercado Pago llega con $ 192.628 de sobra, pero a Santander le faltan $ 74.066 para lo que vence este mes.',
    );
  });

  it('draws the field as a link to sign up, not an input', async () => {
    const { host, field } = await render();
    expect(host.querySelector('input')).toBeNull();
    // Its name is what it shows, so voice control matches it.
    expect(field?.hasAttribute('aria-label')).toBe(false);
    expect(field?.textContent).toContain('Preguntale a platin…');
    expect(field?.textContent).toContain('Crear cuenta');
  });

  it('takes you to sign up as soon as you type on the field', async () => {
    const { field, navigate } = await render();
    if (!field) throw new Error('no field');
    expect(type(field, 'a').defaultPrevented).toBe(true);
    expect(navigate).toHaveBeenCalledWith('/registro');
  });

  it('ignores keys that are not typing', async () => {
    const { field, navigate } = await render();
    if (!field) throw new Error('no field');
    type(field, 'Tab');
    type(field, 'c', { ctrlKey: true });
    type(field, ' ');
    expect(navigate).not.toHaveBeenCalled();
  });

  it('leads the three suggested questions to the agent section', async () => {
    const { host } = await render();
    const suggestions = [...host.querySelectorAll('ul a')];
    expect(suggestions.map((a) => a.textContent?.trim())).toEqual([
      '¿Qué pago la semana que viene?',
      'Cargame 15000 de súper',
      'Subir resumen de la Visa',
    ]);
    expect(suggestions.every((a) => a.getAttribute('href') === '#agente')).toBe(true);
  });
});
