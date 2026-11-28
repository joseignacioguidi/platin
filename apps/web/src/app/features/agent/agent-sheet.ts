import { DialogRef } from '@angular/cdk/dialog';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { AgentPanel } from './agent-panel';

/** The agent on a phone (AGT-01): a sheet almost the height of the screen. */
@Component({
  selector: 'pl-agent-sheet',
  imports: [AgentPanel],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <div
      class="flex h-[92dvh] flex-col overflow-hidden rounded-t-[28px] bg-surface text-ink"
      style="padding-bottom: env(safe-area-inset-bottom)"
    >
      <div class="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-line" aria-hidden="true"></div>
      <pl-agent-panel (closed)="close()" (navigated)="close()" />
    </div>
  `,
})
export class AgentSheet {
  private readonly ref = inject(DialogRef);

  protected close(): void {
    this.ref.close();
  }
}
