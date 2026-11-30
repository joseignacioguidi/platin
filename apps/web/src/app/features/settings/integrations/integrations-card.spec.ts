import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MercadoPagoIntegration } from '../../feeds/mercado-pago-integration';
import type { Integration, IntegrationAction, IntegrationStatus } from './integration';
import { IntegrationsCard } from './integrations-card';
import { TelegramIntegration } from './telegram-integration';

function fake(id: string, name: string, status: IntegrationStatus, linked: boolean) {
  const visible = signal(true);
  const link = vi.fn(async () => undefined);
  const unlink = vi.fn(async () => undefined);
  const item: Integration = {
    id,
    name,
    logo: `/brand/${id}.svg`,
    logoClass: `bg-${id}/12`,
    benefits: [`${name} uno`, `${name} dos`],
    visible,
    status: signal(status),
    action: computed<IntegrationAction>(() =>
      linked ? { kind: 'unlink', run: unlink } : { kind: 'link', run: link },
    ),
    busy: signal(false),
    error: signal(null),
    link,
    unlink,
  };
  return { item, visible, link, unlink };
}

describe('IntegrationsCard (AUTH-10)', () => {
  function setup() {
    const telegram = fake('telegram', 'Telegram', { text: 'Sin vincular', tone: 'idle' }, false);
    const mp = fake(
      'mercado-pago',
      'Mercado Pago',
      { text: 'Vinculado a tu cuenta MP · desde 05/11/2026', tone: 'linked' },
      true,
    );
    TestBed.overrideComponent(IntegrationsCard, {
      set: {
        providers: [
          { provide: TelegramIntegration, useValue: telegram.item },
          { provide: MercadoPagoIntegration, useValue: mp.item },
        ],
      },
    });
    const fixture = TestBed.createComponent(IntegrationsCard);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const row = (id: string) => {
      const el = host.querySelector<HTMLElement>(`li[aria-labelledby="${id}-name"]`);
      if (!el) throw new Error(`no row ${id}`);
      return el;
    };
    return { fixture, host, row, telegram, mp };
  }

  it('one card with a row per app: logo, name, state, button and benefits', () => {
    const { host, row } = setup();
    expect(host.querySelector('h2')?.textContent).toContain('Integraciones');
    expect(host.textContent).toContain(
      'Conectá tus apps para que platin cargue movimientos por vos.',
    );

    const telegram = row('telegram');
    expect(telegram.querySelector('img')?.getAttribute('src')).toBe('/brand/telegram.svg');
    expect(telegram.querySelector('h3')?.textContent?.trim()).toBe('Telegram');
    expect(telegram.textContent).toContain('Sin vincular');
    expect(telegram.querySelector('button')?.textContent?.trim()).toBe('Vincular');
    expect(telegram.querySelectorAll('ul li')).toHaveLength(2);

    const mp = row('mercado-pago');
    expect(mp.textContent).toContain('Vinculado a tu cuenta MP · desde 05/11/2026');
    expect(mp.querySelector('.bg-brand.rounded-full')).not.toBeNull();
    expect(mp.querySelector('button')?.textContent?.trim()).toBe('Desvincular');
  });

  it('the button runs the app’s own link or unlink', () => {
    const { row, telegram, mp } = setup();
    row('telegram').querySelector('button')?.click();
    row('mercado-pago').querySelector('button')?.click();
    expect(telegram.link).toHaveBeenCalledOnce();
    expect(mp.unlink).toHaveBeenCalledOnce();
  });

  it('hides an app the server does not have, and the card when there is none', () => {
    const { fixture, host, telegram, mp } = setup();
    telegram.visible.set(false);
    fixture.detectChanges();
    expect(host.querySelector('li[aria-labelledby="telegram-name"]')).toBeNull();
    expect(host.querySelector('section')).not.toBeNull();
    mp.visible.set(false);
    fixture.detectChanges();
    expect(host.querySelector('section')).toBeNull();
  });
});
