import { HttpClient } from '@angular/common/http';
import { afterNextRender, ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { PublicPlan } from '@platin/contracts';
import { PlMoney } from '@platin/web-ui';
import { firstValueFrom } from 'rxjs';
import { API } from '../core/api';
import { planHighlights, PLANS_TEXTS } from '../features/plans/plans.texts';

const CARD_TONES = ['bg-brand-soft', 'bg-card-soft', 'bg-savings-soft', 'bg-pending-soft'];
const HEADING = 'm-0 font-bold leading-[0.95] tracking-[-0.05em]';

/**
 * LAN-04 (PLN-03): the plans, as the landing's `#planes` section. Prerendered without plans: they
 * are read from GET /plans in the browser after hydration, so a change in the admin panel shows up
 * without deploying. Skeleton cards while they come; if the API doesn't answer, a link to see them
 * in the app.
 */
@Component({
  selector: 'pl-landing-plans',
  imports: [RouterLink, PlMoney],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <section
      id="planes"
      aria-labelledby="planes-titulo"
      class="mx-auto flex max-w-[1240px] scroll-mt-4 flex-col gap-4 px-4 pt-20 sm:px-6 sm:pt-30"
    >
      <h2 id="planes-titulo" [class]="heading + ' text-[clamp(44px,6vw,80px)]'">
        {{ t.heading }}
      </h2>
      <p class="m-0 max-w-[560px] text-lg leading-normal">{{ t.intro }}</p>

      @if (failed()) {
        <p class="mt-4 flex flex-wrap items-center gap-x-2 text-lg" role="alert">
          {{ t.loadError }}
          <a
            routerLink="/app/perfil"
            class="inline-flex min-h-11 items-center font-bold text-brand-strong underline"
            >{{ t.seeInApp }}</a
          >
        </p>
      } @else if (plans(); as plans) {
        <ul
          class="m-0 mt-4 grid list-none gap-4 p-0 sm:gap-5 md:grid-cols-2"
          [class]="plans.length > 2 ? 'lg:grid-cols-3' : 'max-w-[860px]'"
        >
          @for (plan of plans; track plan.id; let i = $index) {
            <li
              data-plan
              class="flex flex-col gap-5 rounded-[28px] border-2 border-ink p-6 sm:p-8"
              [class]="tone(i)"
            >
              <div class="flex flex-col gap-2">
                @if (plan.isDefault) {
                  <span
                    class="self-start rounded-full border-2 border-ink bg-surface px-3 py-1 text-sm font-semibold"
                    >{{ t.defaultBadge }}</span
                  >
                }
                <h3 class="m-0 text-[34px] font-bold tracking-[-0.045em]">{{ plan.name }}</h3>
                @if (plan.description) {
                  <p class="m-0 text-[17px]">{{ plan.description }}</p>
                }
              </div>
              <p class="m-0 flex items-baseline gap-1.5 text-3xl">
                @if (plan.priceArs && plan.priceArs !== '0.00') {
                  <pl-money [amount]="plan.priceArs" />
                  <span class="text-base">{{ t.perMonth }}</span>
                } @else {
                  <span class="font-amount">{{ t.free }}</span>
                }
              </p>
              <ul class="m-0 flex list-none flex-col gap-2.5 p-0 text-[17px]">
                @for (line of highlights(plan); track line.text) {
                  <li class="flex items-baseline gap-2.5">
                    <span
                      class="size-2 shrink-0 -translate-y-0.5 rounded-full border-2 border-ink"
                      [class.bg-ink]="!line.missing"
                      aria-hidden="true"
                    ></span>
                    {{ line.text }}
                  </li>
                }
              </ul>
            </li>
          }
        </ul>
      } @else {
        <div class="mt-4 grid max-w-[860px] gap-4 sm:gap-5 md:grid-cols-2" aria-busy="true">
          <p class="sr-only" role="status">{{ t.loading }}</p>
          @for (tone of skeletonTones; track tone) {
            <div
              data-plan-skeleton
              class="h-[420px] animate-pulse rounded-[28px] border-2 border-ink motion-reduce:animate-none"
              [class]="tone"
              aria-hidden="true"
            ></div>
          }
        </div>
      }
    </section>
  `,
})
export class LandingPlans {
  private readonly http = inject(HttpClient);
  protected readonly t = PLANS_TEXTS.page;
  protected readonly heading = HEADING;
  protected readonly skeletonTones = CARD_TONES.slice(0, 2);
  protected readonly plans = signal<PublicPlan[] | null>(null);
  protected readonly failed = signal(false);
  protected readonly highlights = planHighlights;

  constructor() {
    afterNextRender(() => void this.load());
  }

  private async load(): Promise<void> {
    try {
      this.plans.set(await firstValueFrom(this.http.get<PublicPlan[]>(`${API}/plans`)));
    } catch {
      this.failed.set(true);
    }
  }


  protected tone(index: number): string {
    return CARD_TONES[index % CARD_TONES.length];
  }
}
