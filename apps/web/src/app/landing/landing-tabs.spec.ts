import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { LandingTablist, LandingTabPanel, LandingTabsState } from './landing-tabs';

const TABS = [
  { id: 'uno', label: 'Uno' },
  { id: 'dos', label: 'Dos' },
  { id: 'tres', label: 'Tres' },
];

@Component({
  selector: 'pl-tabs-host',
  imports: [LandingTablist, LandingTabPanel],
  template: `
    <pl-landing-tablist [state]="tabs" />
    @for (tab of tabs.tabs; track tab.id) {
      <div [plLandingTabPanel]="tab.id" [tabs]="tabs">{{ tab.label }} panel</div>
    }
  `,
})
class TabsHost {
  readonly tabs = new LandingTabsState('prueba', 'Pestañas de prueba', TABS);
}

/** Before hydration: only the panels, as the prerendered HTML has them. */
@Component({
  selector: 'pl-panels-host',
  imports: [LandingTabPanel],
  template: `
    @for (tab of tabs.tabs; track tab.id) {
      <div [plLandingTabPanel]="tab.id" [tabs]="tabs">{{ tab.label }} panel</div>
    }
  `,
})
class PanelsHost {
  readonly tabs = new LandingTabsState('prueba', 'Pestañas de prueba', TABS);
}

describe('Landing tabs (LAN-04)', () => {
  async function render() {
    const fixture = TestBed.createComponent(TabsHost);
    await fixture.whenStable();
    const host = fixture.nativeElement as HTMLElement;
    const tabs = () => [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    const panels = () => [...host.querySelectorAll<HTMLElement>('[id^="prueba-panel-"]')];
    const key = async (key: string) => {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      (document.activeElement as HTMLElement).dispatchEvent(event);
      await fixture.whenStable();
      return event;
    };
    return { fixture, host, tabs, panels, key };
  }

  it('shows every panel, with no tablist or roles, until it hydrates', async () => {
    const fixture = TestBed.createComponent(PanelsHost);
    await fixture.whenStable();
    const host = fixture.nativeElement as HTMLElement;
    const panels = [...host.querySelectorAll<HTMLElement>('[id^="prueba-panel-"]')];
    expect(panels).toHaveLength(3);
    expect(panels.every((panel) => !panel.hidden && !panel.hasAttribute('role'))).toBe(true);
    expect(host.querySelector('[role="tablist"]')).toBeNull();
  });

  it('draws an accessible tablist in the browser and shows only the selected panel', async () => {
    const { host, tabs, panels } = await render();
    const tablist = host.querySelector('[role="tablist"]');
    expect(tablist?.getAttribute('aria-label')).toBe('Pestañas de prueba');
    expect(tabs().map((tab) => tab.getAttribute('aria-selected'))).toEqual([
      'true',
      'false',
      'false',
    ]);
    expect(tabs().map((tab) => tab.tabIndex)).toEqual([0, -1, -1]);
    expect(tabs()[0].getAttribute('aria-controls')).toBe('prueba-panel-uno');
    expect(panels()[0].getAttribute('role')).toBe('tabpanel');
    expect(panels()[0].getAttribute('aria-labelledby')).toBe('prueba-tab-uno');
    expect(panels()[0].tabIndex).toBe(0);
    expect(panels().map((panel) => panel.hidden)).toEqual([false, true, true]);
  });

  it('selects a tab on click', async () => {
    const { fixture, tabs, panels } = await render();
    tabs()[1].click();
    await fixture.whenStable();
    expect(tabs()[1].getAttribute('aria-selected')).toBe('true');
    expect(panels().map((panel) => panel.hidden)).toEqual([true, false, true]);
  });

  it('moves and selects with the arrows, Home and End, wrapping around', async () => {
    const { tabs, panels, key } = await render();
    tabs()[0].focus();

    const right = await key('ArrowRight');
    expect(right.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(tabs()[1]);
    expect(panels()[1].hidden).toBe(false);

    await key('End');
    expect(document.activeElement).toBe(tabs()[2]);
    await key('ArrowRight');
    expect(document.activeElement).toBe(tabs()[0]);
    await key('ArrowLeft');
    expect(document.activeElement).toBe(tabs()[2]);
    await key('Home');
    expect(document.activeElement).toBe(tabs()[0]);
    expect(panels().map((panel) => panel.hidden)).toEqual([false, true, true]);
  });

  it('leaves other keys alone (Tab goes on to the panel)', async () => {
    const { tabs, key } = await render();
    tabs()[0].focus();
    const tab = await key('Tab');
    expect(tab.defaultPrevented).toBe(false);
    expect(tabs()[0].getAttribute('aria-selected')).toBe('true');
  });
});
