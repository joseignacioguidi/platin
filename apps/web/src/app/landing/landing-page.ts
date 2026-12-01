import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { PlWink } from '@platin/web-ui';
import { sessionHint } from '../core/auth/session-hint';
import { LandingAgent } from './landing-agent';
import { LandingHeroChat } from './landing-hero-chat';
import { LandingIntegrations } from './landing-integrations';
import { LandingInvestments } from './landing-investments';
import { LandingPlans } from './landing-plans';
import { LANDING_TEXTS } from './landing.texts';

/** Heights (%) and fills of the installments chart: the bars drop as plans end. */
const INSTALLMENT_BARS = [
  { height: 100, fill: 'bg-card' },
  { height: 82, fill: 'bg-card-muted' },
  { height: 82, fill: 'bg-card-muted' },
  { height: 82, fill: 'bg-card-muted' },
  { height: 82, fill: 'bg-card-muted' },
  { height: 49, fill: 'bg-surface' },
] as const;

const HEADING = 'm-0 font-bold leading-[0.95] tracking-[-0.05em]';
const QUESTION_CARD =
  'flex flex-wrap items-center gap-10 rounded-[36px] p-[clamp(28px,4vw,56px)] max-sm:gap-8';
const ROW =
  'flex items-center justify-between gap-4 rounded-[18px] border-2 border-ink px-5 py-4 text-[17px]';
/** A hero sticker: under the chat on small screens, floating at the sides from `xl` on. */
const STICKER =
  'sticker flex flex-col gap-1 rounded-[14px] border-2 border-ink px-4 py-3 text-left xl:absolute';

/**
 * LAN-01, LAN-03 and LAN-04: public landing, prerendered and always light. Coral, sky and rose are
 * used only here. Sections: hero (built around the agent), questions, investments, agent,
 * integrations, plans and closing. One main movement: the wink and the floating stickers in the
 * hero; everything stays still under `prefers-reduced-motion`.
 */
@Component({
  selector: 'pl-landing-page',
  imports: [
    RouterLink,
    PlWink,
    LandingHeroChat,
    LandingInvestments,
    LandingAgent,
    LandingIntegrations,
    LandingPlans,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'pl-light block min-h-dvh overflow-x-clip bg-surface text-ink' },
  styles: `
    .sticker {
      animation: pl-float 6s ease-in-out infinite;
    }
    @keyframes pl-float {
      50% {
        translate: 0 -10px;
      }
    }
    @media (prefers-reduced-motion: reduce) {
      .sticker {
        animation: none;
      }
    }
  `,
  template: `
    <header class="mx-auto max-w-[1240px] px-4 py-5 sm:px-6 sm:py-6">
      <nav
        [attr.aria-label]="t.nav"
        class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2"
      >
        <a
          routerLink="/"
          class="flex min-h-11 items-center gap-2.5 text-2xl font-bold tracking-[-0.05em]"
        >
          <pl-wink class="w-6" />
          {{ t.brand }}
        </a>
        <div class="flex items-center gap-1 sm:gap-2">
          @for (link of t.sections; track link.href) {
            <a
              [href]="link.href"
              class="hidden min-h-11 items-center px-3 text-[15px] font-semibold hover:text-brand-strong lg:flex"
              >{{ link.label }}</a
            >
          }
          @if (hasSession()) {
            <a
              routerLink="/app"
              class="flex min-h-11 items-center whitespace-nowrap rounded-full border-2 border-ink bg-brand px-5 font-bold hover:bg-brand-soft"
              >{{ t.openApp }}</a
            >
          } @else {
            <a
              routerLink="/ingresar"
              class="flex min-h-11 items-center whitespace-nowrap px-3 font-semibold hover:text-brand-strong sm:px-4"
              >{{ t.login }}</a
            >
            <a
              routerLink="/registro"
              class="flex min-h-11 items-center whitespace-nowrap rounded-full border-2 border-ink bg-brand px-5 font-bold hover:bg-brand-soft"
              >{{ t.register }}</a
            >
          }
        </div>
      </nav>
    </header>

    <main>
      <section
        class="relative mx-auto flex max-w-[1240px] flex-col items-center px-4 pb-6 pt-6 text-center sm:px-6 sm:pt-9"
      >
        <div class="relative z-10 flex w-full max-w-[700px] flex-col items-center">
          <pl-wink class="w-14 sm:w-20" [animated]="true" [label]="t.faceLabel" />
          <h1
            class="m-0 mt-4 text-[clamp(60px,9vw,112px)] font-bold leading-[0.9] tracking-[-0.06em]"
          >
            {{ t.taglineTop }}<br />{{ t.taglineBottom }}
          </h1>
          <p class="m-0 mt-5 max-w-[540px] text-[17px] leading-normal sm:mt-6 sm:text-lg">
            {{ t.pitch }}
          </p>
          <pl-landing-hero-chat class="mt-7 sm:mt-9" />
        </div>

        <!-- Drawings: under the chat on small screens, floating at the sides from xl on. -->
        <div
          class="mt-10 flex max-w-[640px] flex-wrap items-center justify-center gap-2.5 xl:pointer-events-none xl:absolute xl:inset-x-6 xl:inset-y-0 xl:mt-0 xl:block xl:max-w-none"
          aria-hidden="true"
        >
          <div [class]="sticker + ' -rotate-6 bg-coral xl:left-0 xl:top-[120px]'">
            <span class="text-[13px] font-semibold">{{ t.stickers.expenseLabel }}</span>
            <span class="font-amount text-xl font-medium">{{ t.stickers.expenseAmount }}</span>
          </div>
          <div
            [class]="
              sticker +
              ' w-[160px] rotate-4 gap-2.5 bg-card [animation-delay:-1.5s] xl:-left-5 xl:top-[470px]'
            "
          >
            <span class="flex justify-between text-[13px] font-semibold">
              <span>{{ t.stickers.installmentsLabel }}</span>
              <span class="font-amount">{{ t.stickers.installmentsCount }}</span>
            </span>
            <span class="block h-1.5 rounded-full bg-surface">
              <span class="block h-1.5 w-1/3 rounded-full bg-ink"></span>
            </span>
          </div>
          <div
            [class]="sticker + ' rotate-5 bg-sky [animation-delay:-4.2s] xl:right-0 xl:top-[110px]'"
          >
            <span class="text-[13px] font-semibold"
              >{{ t.stickers.portfolioLabel
              }}<span class="xl:hidden">{{ t.stickers.portfolioDetail }}</span></span
            >
            <span class="font-amount text-xl font-medium">{{ t.stickers.portfolioAmount }}</span>
          </div>
          <div
            [class]="
              sticker +
              ' -rotate-4 rounded-full bg-pending text-sm font-bold [animation-delay:-2.4s] xl:-right-7 xl:top-[470px]'
            "
          >
            <span
              >{{ t.stickers.mercadoPago }}
              <span class="font-amount">{{ t.stickers.mercadoPagoAmount }}</span></span
            >
          </div>
          <div
            [class]="sticker + ' rotate-3 bg-rose [animation-delay:-5s] xl:right-22 xl:top-[700px]'"
          >
            <span class="text-[13px] font-semibold">{{ t.stickers.reserveLabel }}</span>
            <span class="font-amount text-xl font-medium">{{ t.stickers.reserveAmount }}</span>
          </div>
        </div>
      </section>

      <!-- Below the fold: prerendered, hydrated only when it scrolls into view. -->
      @defer (hydrate on viewport) {
        <section
          id="preguntas"
          class="mx-auto flex max-w-[1240px] scroll-mt-4 flex-col gap-8 px-4 pt-20 sm:px-6 sm:pt-30"
          aria-labelledby="preguntas-titulo"
        >
          <h2
            id="preguntas-titulo"
            [class]="heading + ' mb-4 max-w-[760px] text-[clamp(40px,5vw,64px)]'"
          >
            {{ t.questionsTitle }}
          </h2>

          <article [class]="questionCard + ' bg-brand-soft'">
            <div class="flex flex-[1_1_420px] flex-col gap-4">
              <h3 [class]="heading + ' text-[clamp(34px,4vw,52px)]'">{{ t.free.title }}</h3>
              <p class="m-0 max-w-[480px] text-lg leading-normal sm:text-[19px]">
                {{ t.free.body }}
              </p>
            </div>
            <div class="flex flex-[1_1_300px] flex-col gap-3.5">
              <span
                class="font-amount text-[clamp(44px,5vw,64px)] font-semibold tracking-[-0.04em]"
                >{{ t.free.amount }}</span
              >
              <span
                class="self-start rounded-full border-2 border-ink bg-surface px-3.5 py-1.5 font-bold"
                >{{ t.free.perDayPrefix }}<span class="font-amount">{{ t.free.perDayAmount }}</span
                >{{ t.free.perDaySuffix }}</span
              >
              <div role="img" [attr.aria-label]="t.free.barAria" class="flex h-[18px] gap-1">
                <div class="w-[60%] rounded-[9px_3px_3px_9px] border-2 border-ink bg-pending"></div>
                <div class="w-[40%] rounded-[3px_9px_9px_3px] border-2 border-ink bg-brand"></div>
              </div>
              <div class="flex flex-wrap gap-4 text-[15px]" aria-hidden="true">
                <span>{{ t.free.spent }}</span>
                <span class="font-bold">{{ t.free.left }}</span>
              </div>
            </div>
          </article>

          <article [class]="questionCard + ' flex-wrap-reverse bg-card-soft'">
            <div
              class="grid h-[180px] flex-[1_1_300px] grid-cols-6 items-end gap-2.5"
              role="img"
              [attr.aria-label]="t.installments.chartAria"
            >
              @for (bar of bars; track $index) {
                <div
                  class="rounded-xl border-2 border-ink"
                  [class]="bar.fill"
                  [style.height.%]="bar.height"
                ></div>
              }
            </div>
            <div class="flex flex-[1_1_420px] flex-col gap-4">
              <h3 [class]="heading + ' text-[clamp(34px,4vw,52px)]'">
                {{ t.installments.title }}
              </h3>
              <p class="m-0 max-w-[480px] text-lg leading-normal sm:text-[19px]">
                {{ t.installments.body }}
              </p>
            </div>
          </article>

          <article [class]="questionCard + ' bg-savings-soft'">
            <div class="flex flex-[1_1_420px] flex-col gap-4">
              <h3 [class]="heading + ' text-[clamp(34px,4vw,52px)]'">{{ t.enough.title }}</h3>
              <p class="m-0 max-w-[480px] text-lg leading-normal sm:text-[19px]">
                {{ t.enough.body }}
              </p>
            </div>
            <ul class="m-0 flex flex-[1_1_300px] list-none flex-col gap-3 p-0">
              @for (account of t.enough.rows; track account.account) {
                <li
                  class="flex flex-col gap-2 rounded-[18px] border-2 border-ink bg-surface px-5 py-4"
                >
                  <span class="flex justify-between gap-4 text-[17px] font-bold">
                    <span>{{ account.account }}</span>
                    <span class="font-amount">{{ account.balance }}</span>
                  </span>
                  <span class="flex flex-wrap items-center justify-between gap-2 text-[15px]">
                    <span
                      >{{ t.enough.pays }}<span class="font-amount">{{ account.pays }}</span
                      >{{ t.enough.thisMonth }}</span
                    >
                    <span
                      class="rounded-full border-2 border-ink px-2.5 py-0.5 font-bold"
                      [class]="account.short ? 'bg-coral' : 'bg-brand'"
                      >{{ account.status }}</span
                    >
                  </span>
                </li>
              }
            </ul>
          </article>

          <article [class]="questionCard + ' flex-wrap-reverse bg-pending-soft'">
            <ul class="m-0 flex flex-[1_1_300px] list-none flex-col gap-2.5 p-0">
              @for (item of t.fixed.rows; track item.label) {
                <li [class]="row + (item.kind === 'pending' ? ' bg-pending' : ' bg-surface')">
                  <span>{{ item.label }}</span>
                  <span
                    [class]="
                      item.kind === 'pending'
                        ? 'font-bold'
                        : item.kind === 'income'
                          ? 'font-amount font-bold text-brand-strong'
                          : 'font-amount font-bold'
                    "
                    >{{ item.value }}</span
                  >
                </li>
              }
            </ul>
            <div class="flex flex-[1_1_420px] flex-col gap-4">
              <h3 [class]="heading + ' text-[clamp(34px,4vw,52px)]'">{{ t.fixed.title }}</h3>
              <p class="m-0 max-w-[480px] text-lg leading-normal sm:text-[19px]">
                {{ t.fixed.body }}
              </p>
            </div>
          </article>
        </section>

        <pl-landing-investments />
        <pl-landing-agent />
        <pl-landing-integrations />
        <pl-landing-plans />

        <section class="px-4 pb-20 pt-20 sm:px-6 sm:pb-24 sm:pt-30" aria-labelledby="cierre">
          <div
            class="mx-auto flex max-w-[1192px] flex-wrap items-center justify-between gap-10 rounded-[40px] bg-ink p-[clamp(32px,6vw,88px)] text-on-ink"
          >
            <div class="flex max-w-[640px] flex-col gap-5">
              <h2 id="cierre" [class]="heading + ' text-[clamp(40px,5vw,72px)]'">
                {{ t.closingTitle }}
              </h2>
              <p class="m-0 text-lg leading-normal opacity-80 sm:text-[19px]">
                {{ t.closingBody }}
              </p>
              <a
                routerLink="/registro"
                class="flex min-h-14 items-center self-start rounded-full bg-brand px-7 text-lg font-bold text-ink hover:bg-brand-soft"
                >{{ t.registerFree }}</a
              >
            </div>
            <pl-wink class="w-[140px] text-brand sm:w-[180px]" [animated]="true" />
          </div>
        </section>
      }
    </main>

    <footer
      class="mx-auto flex max-w-[1240px] flex-wrap justify-between gap-4 px-4 pb-12 text-[15px] text-muted sm:px-6"
    >
      <span
        ><strong class="text-ink">{{ t.brand }}</strong
        >. {{ t.footerTagline }}</span
      >
      <a
        href="#planes"
        class="-my-3 inline-flex min-h-11 items-center font-semibold text-ink hover:text-brand-strong"
        >{{ t.plans }}</a
      >
      <span>{{ t.footerMade }}</span>
    </footer>
  `,
})
export class LandingPage {
  protected readonly t = LANDING_TEXTS;
  /** Signed in: the nav takes you to the app instead of offering to sign in. */
  protected readonly hasSession = sessionHint();
  protected readonly sticker = STICKER;
  protected readonly bars = INSTALLMENT_BARS;
  protected readonly heading = HEADING;
  protected readonly questionCard = QUESTION_CARD;
  protected readonly row = ROW;
}
