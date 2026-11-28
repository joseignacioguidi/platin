import { inject, Injectable } from '@angular/core';
import type { TextEntryDraft } from '@platin/domain';
import { PlBottomSheet } from '@platin/web-ui';
import { QUICK_ENTRY_TEXTS } from './quick-entry.texts';

/** What the sheet opens with: a draft to edit (the agent's "Editar", AGT-04). */
export interface QuickEntryData {
  draft: TextEntryDraft;
  /** The account balance of the draft, when it goes to an account. */
  pocketId: string | null;
}

/** Opens the quick entry sheet (from the + button or Ctrl+K). */
@Injectable({ providedIn: 'root' })
export class QuickEntryLauncher {
  private readonly sheet = inject(PlBottomSheet);
  private open$: Promise<unknown> | null = null;

  open(): void {
    void this.openWith();
  }

  /** Resolves `true` when something was saved. */
  openWith(data?: QuickEntryData): Promise<boolean> {
    if (this.open$) return Promise.resolve(false);
    const open = import('./quick-entry-sheet')
      .then(({ QuickEntrySheet }) => {
        const ref = this.sheet.open(QuickEntrySheet, {
          ariaLabel: QUICK_ENTRY_TEXTS.title,
          data,
        });
        return new Promise<boolean>((resolve) => ref.closed.subscribe((saved) => resolve(saved === true)));
      })
      .finally(() => (this.open$ = null));
    this.open$ = open;
    return open;
  }
}
