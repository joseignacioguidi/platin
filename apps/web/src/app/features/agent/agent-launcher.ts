import { inject, Injectable } from '@angular/core';
import { PlBottomSheet } from '@platin/web-ui';
import { AgentStore } from './agent.store';
import { AGENT_TEXTS } from './agent.texts';

/** Same breakpoint as the shell's sidebar (`lg`). */
const DESKTOP = '(min-width: 1024px)';

/**
 * Opens the agent (AGT-01): the side panel of the shell on a desktop, so the person keeps
 * navigating with it open; a sheet on a phone.
 */
@Injectable({ providedIn: 'root' })
export class AgentLauncher {
  private readonly sheet = inject(PlBottomSheet);
  private readonly store = inject(AgentStore);
  private opening: Promise<unknown> | null = null;

  open(): void {
    if (typeof window !== 'undefined' && window.matchMedia(DESKTOP).matches) {
      this.store.panelOpen.set(true);
      return;
    }
    if (this.opening) return;
    this.opening = import('./agent-sheet')
      .then(({ AgentSheet }) => {
        const ref = this.sheet.open(AgentSheet, { ariaLabel: AGENT_TEXTS.title });
        return new Promise((resolve) => ref.closed.subscribe(resolve));
      })
      .finally(() => (this.opening = null));
  }

  toggle(): void {
    if (this.store.panelOpen()) this.store.panelOpen.set(false);
    else this.open();
  }
}
