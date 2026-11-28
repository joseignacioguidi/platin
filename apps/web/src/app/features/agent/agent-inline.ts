import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { splitAgentText } from '@platin/contracts';
import { PlMoney } from '@platin/web-ui';

/** A line of text whose amounts (`{{money:…}}`) go with pl-money, so "ocultar montos" hides them. */
@Component({
  selector: 'pl-agent-inline',
  imports: [PlMoney],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `@for (segment of segments(); track $index) {@if (segment.kind === 'money') {<pl-money [amount]="segment.amount" [currency]="segment.currency" />} @else {{{ segment.text }}}}`,
})
export class AgentInline {
  readonly text = input.required<string>();
  protected readonly segments = computed(() => splitAgentText(this.text()));
}
