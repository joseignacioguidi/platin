import { NgComponentOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { LucideCheck } from '@lucide/angular';
import { PlButton } from '@platin/web-ui';
import { MercadoPagoIntegration } from '../../feeds/mercado-pago-integration';
import { PROFILE_GROUP } from '../profile-group';
import { SETTINGS_TEXTS } from '../settings.texts';
import type { Integration } from './integration';
import { TelegramIntegration } from './telegram-integration';

/**
 * AUTH-10, Integraciones: the apps that load movements for the user, one row each with its logo,
 * state, button and what it does. Hidden when the server has none configured.
 */
@Component({
  selector: 'pl-integrations-card',
  imports: [PlButton, LucideCheck, NgComponentOutlet],
  providers: [TelegramIntegration, MercadoPagoIntegration],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (shown().length) {
      <section [class]="group.section" aria-labelledby="integrations-title">
        <div class="flex flex-col gap-1">
          <h2 id="integrations-title" [class]="group.title">{{ t.title }}</h2>
          <p class="mx-2 text-[13px] text-muted lg:mx-0 lg:text-sm">{{ t.subtitle }}</p>
        </div>
        <div [class]="group.body">
          <ul class="flex flex-col divide-y divide-line-soft lg:border-t lg:border-line-soft">
            @for (item of shown(); track item.id) {
              <li
                class="grid grid-cols-[2.5rem_minmax(0,1fr)] gap-x-3 py-4 first:pt-0 last:pb-0 lg:first:pt-5"
                [attr.aria-labelledby]="item.id + '-name'"
              >
                <span
                  [class]="
                    'inline-flex size-10 items-center justify-center rounded-xl ' + item.logoClass
                  "
                  aria-hidden="true"
                >
                  <img
                    [src]="item.logo"
                    alt=""
                    [width]="item.logoSize ?? 20"
                    [height]="item.logoSize ?? 20"
                  />
                </span>
                <div class="flex min-w-0 flex-col gap-3">
                  <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
                    <div class="flex min-w-0 flex-[1_1_9rem] flex-col">
                      <h3 [id]="item.id + '-name'" class="text-[15px] font-bold">
                        {{ item.name }}
                      </h3>
                      <p
                        class="text-sm"
                        [class.text-muted]="item.status().tone !== 'attention'"
                        [class.font-semibold]="item.status().tone === 'attention'"
                        [class.text-pending-ink]="item.status().tone === 'attention'"
                      >
                        <!-- Inline, so a wrapped state keeps the dot on its first line. -->
                        @if (item.status().tone === 'linked') {
                          <span
                            class="mr-1.5 mb-px inline-block size-2 rounded-full bg-brand align-middle"
                            aria-hidden="true"
                          ></span>
                        }
                        {{ item.status().text }}
                      </p>
                    </div>
                    @if (item.action(); as action) {
                      @if (action.kind === 'link') {
                        <button
                          plButton
                          size="sm"
                          type="button"
                          class="shrink-0"
                          [disabled]="item.busy()"
                          (click)="action.run()"
                        >
                          {{ action.label ?? t.link }}
                        </button>
                      } @else {
                        <button
                          plButton="secondary"
                          size="sm"
                          type="button"
                          class="shrink-0 text-expense-ink!"
                          [disabled]="item.busy()"
                          (click)="action.run()"
                        >
                          {{ action.label ?? t.unlink }}
                        </button>
                      }
                    }
                  </div>
                  <ul class="flex flex-col gap-1.5">
                    @for (benefit of item.benefits; track benefit) {
                      <li class="flex gap-2 text-sm text-muted">
                        <svg
                          lucideCheck
                          [size]="18"
                          class="mt-px shrink-0 text-brand"
                          aria-hidden="true"
                        ></svg>
                        {{ benefit }}
                      </li>
                    }
                  </ul>
                  @if (item.error()) {
                    <p class="rounded-2xl bg-expense-soft px-4 py-3 text-sm" role="alert">
                      {{ item.error() }}
                    </p>
                  }
                  @if (item.detail) {
                    <ng-container *ngComponentOutlet="item.detail" />
                  }
                </div>
              </li>
            }
          </ul>
        </div>
      </section>
    }
  `,
})
export class IntegrationsCard {
  protected readonly t = SETTINGS_TEXTS.integrations;
  protected readonly group = PROFILE_GROUP;

  /** The apps, in the order they show. A new one is a provider above and an item here. */
  private readonly items: readonly Integration[] = [
    inject(TelegramIntegration),
    inject(MercadoPagoIntegration),
  ];
  protected readonly shown = computed(() => this.items.filter((item) => item.visible()));
}
