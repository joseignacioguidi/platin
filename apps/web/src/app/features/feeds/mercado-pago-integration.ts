import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  Injectable,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { localDateAt } from '@platin/domain';
import { formatDate, PlBottomSheet, PlButton } from '@platin/web-ui';
import { errorMessage } from '../../core/errors';
import type {
  Integration,
  IntegrationAction,
  IntegrationStatus,
} from '../settings/integrations/integration';
import { SETTINGS_TEXTS } from '../settings/settings.texts';
import { FeedAccountSheet } from './feed-account-sheet';
import { FeedsStore } from './feeds.store';
import { FEEDS_TEXTS } from './feeds.texts';

const t = FEEDS_TEXTS;
const texts = SETTINGS_TEXTS.integrations;

/**
 * AUTH-10, Integraciones: Mercado Pago (MPG-01, 07, 10). "Vincular" goes straight to authorize,
 * and the API brings the browser back to Perfil › Mercado Pago to choose the account; the rest
 * (reserves, "Para revisar") stays on that screen. Hidden when the server has no credentials.
 */
@Injectable()
export class MercadoPagoIntegration implements Integration {
  readonly id = 'mercado-pago';
  readonly name = t.title;
  readonly logo = '/brand/mercado-pago.svg';
  readonly logoClass = 'bg-mercado-pago/12';
  /** The mark is a wide ellipse: larger, so it fills the square like Telegram's circle. */
  readonly logoSize = 32;
  readonly benefits = t.benefits;
  readonly detail = MercadoPagoDetail;

  readonly store = inject(FeedsStore);
  private readonly sheet = inject(PlBottomSheet);

  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly confirming = signal(false);

  readonly visible = computed(() => !!this.store.mercadoPago());
  readonly status = computed<IntegrationStatus>(() => {
    const connection = this.store.connection();
    if (!connection) return { text: t.notConnected, tone: 'idle' };
    if (connection.status === 'NEEDS_RECONNECT')
      return { text: t.needsReconnect, tone: 'attention' };
    if (connection.status === 'NEEDS_ACCOUNT' || !connection.account) {
      return { text: t.needsAccount, tone: 'attention' };
    }
    const since = formatDate(localDateAt(new Date(connection.connectedAt)));
    return { text: texts.linkedTo(connection.account.name, since), tone: 'linked' };
  });
  readonly action = computed<IntegrationAction | null>(() => {
    const connection = this.store.connection();
    if (!connection) {
      return {
        kind: 'link',
        label: this.busy() ? t.connecting : undefined,
        run: () => this.link(),
      };
    }
    if (connection.status === 'NEEDS_RECONNECT') {
      return {
        kind: 'link',
        label: this.busy() ? t.connecting : t.reconnect,
        run: () => this.link(),
      };
    }
    if (connection.status === 'NEEDS_ACCOUNT' || !connection.account) {
      return { kind: 'link', label: t.chooseAccount, run: () => this.chooseAccount() };
    }
    return this.confirming() ? null : { kind: 'unlink', run: () => this.confirming.set(true) };
  });

  /** MPG-01: the server sets the feed_tx cookie, then the browser leaves to authorize. */
  async link(): Promise<void> {
    await this.run(async () => {
      const url = await this.store.connect();
      window.location.assign(url);
    });
  }

  /** MPG-10, after "Sí, desconectar". */
  async unlink(): Promise<void> {
    await this.run(async () => {
      await this.store.disconnect();
      this.confirming.set(false);
    });
  }

  chooseAccount(): void {
    this.sheet.open(FeedAccountSheet, { ariaLabel: t.account.title });
  }

  private async run(action: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      await action();
    } catch (error) {
      this.error.set(errorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }
}

/** Under the Mercado Pago row: what is waiting in "Para revisar", its screen and the confirmation. */
@Component({
  selector: 'pl-mercado-pago-detail',
  imports: [PlButton, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-3 empty:hidden' },
  template: `
    @if (mp.store.connection(); as connection) {
      @if (t.summary(connection.heldCount); as summary) {
        <p class="text-sm font-semibold text-pending-ink">{{ summary }}</p>
      }
      @if (mp.confirming()) {
        <div class="flex flex-col gap-2 rounded-2xl border border-expense p-4">
          <p class="text-[15px] font-semibold">{{ t.disconnectConfirm }}</p>
          <p class="text-sm text-muted">{{ t.disconnectBody }}</p>
          <!-- Side by side when they fit; stacked in the narrow column of a phone. -->
          <div class="flex flex-wrap gap-2 *:flex-[1_1_9rem] *:whitespace-nowrap">
            <button plButton="secondary" type="button" (click)="mp.confirming.set(false)">
              {{ t.cancel }}
            </button>
            <button plButton="danger" type="button" [disabled]="mp.busy()" (click)="mp.unlink()">
              {{ t.disconnectYes }}
            </button>
          </div>
        </div>
      } @else {
        <a plButton="secondary" size="sm" class="self-start" routerLink="/app/perfil/mercado-pago">
          {{ t.open }}
        </a>
      }
    }
  `,
})
export class MercadoPagoDetail {
  protected readonly t = t;
  protected readonly mp = inject(MercadoPagoIntegration);
}
