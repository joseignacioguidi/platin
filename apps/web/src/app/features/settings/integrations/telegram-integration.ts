import { HttpClient, httpResource } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  Injectable,
  signal,
} from '@angular/core';
import { LucideTrash2 } from '@lucide/angular';
import {
  plainMessage,
  TEXT_ENTRY_MESSAGES,
  type TelegramLinkCode,
  type TelegramStatus,
  type UnparsedMessage,
} from '@platin/contracts';
import { localDateAt, type TextEntryError } from '@platin/domain';
import { formatDate, PlButton } from '@platin/web-ui';
import { firstValueFrom } from 'rxjs';
import { API } from '../../../core/api';
import { errorMessage } from '../../../core/errors';
import { SETTINGS_TEXTS } from '../settings.texts';
import type { Integration, IntegrationAction, IntegrationStatus } from './integration';

const t = SETTINGS_TEXTS.telegram;
const texts = SETTINGS_TEXTS.integrations;

function when(instant: string): string {
  return formatDate(localDateAt(new Date(instant)));
}

/**
 * BOT-01 and BOT-06: link Telegram with a link or a code (10 minutes, one use), unlink it, and
 * the messages the bot did not understand. Hidden when the bot is not configured.
 */
@Injectable()
export class TelegramIntegration implements Integration {
  readonly id = 'telegram';
  readonly name = t.title;
  readonly logo = '/brand/telegram.svg';
  readonly logoClass = 'bg-telegram/12';
  readonly benefits = t.benefits;
  readonly detail = TelegramDetail;

  private readonly http = inject(HttpClient);

  readonly state = httpResource<TelegramStatus>(() => `${API}/telegram/link`);
  readonly unparsed = httpResource<UnparsedMessage[]>(() =>
    this.state.value()?.link ? `${API}/telegram/unparsed` : undefined,
  );
  readonly code = signal<TelegramLinkCode | null>(null);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  private readonly now = signal(Date.now());
  private codeCreatedAt = 0;

  readonly visible = computed(() => !!this.state.value()?.enabled);
  readonly linked = computed(() => !!this.state.value()?.link);
  readonly status = computed<IntegrationStatus>(() => {
    const link = this.state.value()?.link;
    return link
      ? { text: texts.linkedAs(link.firstName, when(link.linkedAt)), tone: 'linked' }
      : { text: t.notLinked, tone: 'idle' };
  });
  readonly action = computed<IntegrationAction | null>(() => {
    if (this.linked()) return { kind: 'unlink', run: () => this.unlink() };
    return this.code() ? null : { kind: 'link', run: () => this.link() };
  });

  /** Seconds until the code expires. */
  readonly remaining = computed(() => {
    const code = this.code();
    if (!code) return 0;
    return Math.max(0, Math.round((Date.parse(code.expiresAt) - this.now()) / 1000));
  });
  readonly remainingText = computed(() => {
    const seconds = this.remaining();
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  });

  constructor() {
    const timer = setInterval(() => {
      if (!this.code()) return;
      this.now.set(Date.now());
      // Linked from the phone: the profile notices it while the code is shown.
      const link = this.state.value()?.link;
      if (link && Date.parse(link.linkedAt) >= this.codeCreatedAt) {
        this.code.set(null);
        this.unparsed.reload();
      } else if (this.remaining() % 5 === 0) {
        this.state.reload();
      }
    }, 1000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  /** A new code; also "Cambiar de Telegram" while linked. */
  async link(): Promise<void> {
    await this.run(async () => {
      this.codeCreatedAt = Date.now() - 1000;
      this.code.set(
        await firstValueFrom(this.http.post<TelegramLinkCode>(`${API}/telegram/link-code`, {})),
      );
      this.now.set(Date.now());
    });
  }

  async unlink(): Promise<void> {
    await this.run(async () => {
      await firstValueFrom(this.http.delete(`${API}/telegram/link`));
      this.code.set(null);
      this.state.reload();
    });
  }

  async removeOne(item: UnparsedMessage): Promise<void> {
    await this.run(async () => {
      await firstValueFrom(this.http.delete(`${API}/telegram/unparsed/${item.id}`));
      this.unparsed.reload();
    });
  }

  async removeAll(): Promise<void> {
    await this.run(async () => {
      await firstValueFrom(this.http.delete(`${API}/telegram/unparsed`));
      this.unparsed.reload();
    });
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

/** Under the Telegram row: "Cambiar de Telegram", the code to link and the unparsed messages. */
@Component({
  selector: 'pl-telegram-detail',
  imports: [PlButton, LucideTrash2],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-4 empty:hidden' },
  template: `
    @if (tg.linked() && !tg.code()) {
      <button
        plButton="secondary"
        size="sm"
        type="button"
        class="self-start"
        aria-describedby="telegram-relink-hint"
        [disabled]="tg.busy()"
        (click)="tg.link()"
      >
        {{ t.relink }}
      </button>
      <span id="telegram-relink-hint" class="sr-only">{{ t.relinkHint }}</span>
    }

    @if (tg.code(); as code) {
      <div class="flex flex-col gap-3 rounded-2xl border border-line p-4">
        <a plButton size="lg" [href]="code.url" target="_blank" rel="noopener">
          {{ t.open }}
        </a>
        <p class="text-sm text-muted">{{ t.orSend }}</p>
        <p class="font-amount text-center text-xl font-semibold whitespace-nowrap">
          /vincular {{ code.code }}
        </p>
        <p class="text-center text-sm text-muted" role="timer" aria-live="off">
          {{ tg.remaining() > 0 ? t.expiresIn(tg.remainingText()) : t.expired }}
        </p>
        @if (tg.remaining() === 0) {
          <button plButton="secondary" type="button" (click)="tg.link()">
            {{ t.newCode }}
          </button>
        }
      </div>
    }

    @if (tg.linked()) {
      <div class="flex flex-col gap-2 border-t border-line-soft pt-4">
        <h4 class="text-[15px] font-bold">{{ t.unparsedTitle }}</h4>
        @if ((tg.unparsed.value() ?? []).length === 0) {
          <p class="text-[13px] text-muted">{{ t.unparsedHint }} {{ t.unparsedEmpty }}</p>
        } @else {
          <p class="text-[13px] text-muted">{{ t.unparsedHint }}</p>
          <ul class="flex flex-col divide-y divide-line-soft">
            @for (item of tg.unparsed.value(); track item.id) {
              <li class="flex min-h-14 items-center gap-2 py-2">
                <div class="min-w-0 flex-1">
                  <p class="truncate text-[15px]">{{ item.text }}</p>
                  <p class="text-xs text-muted">
                    {{ when(item.createdAt) }} · {{ reason(item.error) }}
                  </p>
                </div>
                <button
                  plButton="ghost"
                  size="icon"
                  type="button"
                  [attr.aria-label]="t.removeOne(item.text)"
                  (click)="tg.removeOne(item)"
                >
                  <svg lucideTrash2 [size]="18" aria-hidden="true"></svg>
                </button>
              </li>
            }
          </ul>
          <button plButton="secondary" type="button" class="self-start" (click)="tg.removeAll()">
            {{ t.removeAll }}
          </button>
        }
      </div>
    }
  `,
})
export class TelegramDetail {
  protected readonly t = t;
  protected readonly tg = inject(TelegramIntegration);
  protected readonly when = when;

  protected reason(code: string): string {
    const message = TEXT_ENTRY_MESSAGES[code as TextEntryError];
    return message ? plainMessage(message) : code;
  }
}
