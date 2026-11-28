import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  Injector,
  signal,
} from '@angular/core';
import {
  createPocketRequestSchema,
  type Instrument,
  type HoldingRequest,
  type Listing,
  type Pocket,
  type TermDepositRequest,
} from '@platin/contracts';
import type { Currency, PocketKind } from '@platin/domain';
import {
  parseTypedAmount,
  PlButton,
  PlCurrencySelect,
  PlSegmented,
  PlSegmentOption,
  PlSelect,
  PlSelectOption,
  PlSheet,
} from '@platin/web-ui';
import { errorMessage } from '../../core/errors';
import { FormField, INPUT_CLASS } from '../../core/forms/form-field';
import { showPlanBlock } from '../plans/plan-gate';
import { PlanStore } from '../plans/plan.store';
import { PLANS_TEXTS } from '../plans/plans.texts';
import {
  emptyHoldingDraft,
  HoldingDraft,
  HoldingFields,
  holdingCreate,
  holdingRequest,
  PRICED_INSTRUMENTS,
} from '../investments/holding-fields';
import { InvestmentsStore } from '../investments/investments.store';
import { INVESTMENTS_TEXTS } from '../investments/investments.texts';
import {
  draftFromTerms,
  emptyTermDepositDraft,
  TermDepositDraft,
  TermDepositFields,
  termDepositRequest,
} from '../investments/term-deposit-fields';
import { ACCOUNT_KIND_ICONS } from './account-form-sheet';
import { AccountsStore } from './accounts.store';
import { ACCOUNTS_TEXTS } from './accounts.texts';

export interface PocketFormData {
  /** Without it (from Ahorros or Inversiones), the form asks for the account. */
  accountId?: string;
  /** Initial kind of a new reserve. */
  kind?: PocketKind;
  /** The account's balance in another currency instead of a reserve. */
  balance?: boolean;
  /** Editing; without it, a new reserve of the account. */
  pocket?: Pocket;
}

/** The uses of a reserve, as "¿Para qué es?" offers them. */
const RESERVE_KINDS = ['SPENDING', 'SAVINGS', 'INVESTMENT'] as const;

const AVAILABLE_NAME = 'Disponible';

const INSTRUMENTS: Instrument[] = [
  'CEDEAR',
  'STOCK',
  'MUTUAL_FUND',
  'TERM_DEPOSIT',
  'CRYPTO',
  'BOND',
  'CORPORATE_BOND',
  'OTHER',
];

/**
 * CTA-02: a reserve inside an account, with its currency, its use and today's balance; or the
 * account's balance in another currency.
 */
@Component({
  selector: 'pl-pocket-form-sheet',
  imports: [
    PlSheet,
    PlButton,
    PlSegmented,
    PlSelect,
    PlCurrencySelect,
    FormField,
    TermDepositFields,
    HoldingFields,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <pl-sheet [heading]="heading">
      @if (askAccount) {
        <pl-form-field [label]="f.account" controlId="pocket-account">
          <pl-select
            inputId="pocket-account"
            [label]="f.account"
            [placeholder]="f.accountPlaceholder"
            [options]="accountOptions()"
            [value]="accountId()"
            (valueChange)="accountId.set($event)"
          />
        </pl-form-field>
      }
      @if (!isBalance) {
        <pl-form-field [label]="f.name" controlId="pocket-name">
          <input
            id="pocket-name"
            type="text"
            maxlength="60"
            [class]="input"
            [placeholder]="f.namePlaceholder"
            [value]="name()"
            (input)="name.set(value($event))"
          />
        </pl-form-field>
        <div class="flex flex-col gap-1.5">
          <span class="text-sm font-medium">{{ f.kind }}</span>
          <pl-segmented
            [label]="f.kind"
            [options]="kinds()"
            [(value)]="kind"
            (lockedChoose)="showInvestmentsBlock()"
          />
          <p class="text-sm text-muted">{{ f.kindHints[kind()] }}</p>
        </div>
      }
      @if (kind() === 'INVESTMENT') {
        <pl-form-field [label]="f.instrument" controlId="pocket-instrument">
          <pl-select
            inputId="pocket-instrument"
            [label]="f.instrument"
            [options]="instruments"
            [value]="instrument()"
            (valueChange)="instrument.set($event ?? 'OTHER')"
          />
        </pl-form-field>
        @if (priced()) {
          @if (linkedListing(); as listing) {
            <!-- Already linked: units and going back to manual live in its detail. -->
            <p class="rounded-2xl bg-brand-soft px-4 py-3 text-sm">
              {{ link.title }}: <strong>{{ listing.symbol }}</strong> · {{ listing.name }}
            </p>
          } @else {
            <pl-holding-fields
              [type]="instrument()"
              [currency]="currency()"
              [creating]="!pocket"
              [(draft)]="holding"
            />
          }
        }
        @if (instrument() === 'TERM_DEPOSIT') {
          <!-- INV-12: with its terms the value is calculated; without them, it goes by hand. -->
          <pl-term-deposit-fields [(draft)]="termDeposit" [currency]="currency()" />
          <p class="-mt-2 text-sm text-muted">{{ td.optionalHint }}</p>
        }
      }
      @if (!pocket) {
        <div class="flex flex-col gap-1.5">
          <span class="text-sm font-medium">{{ f.currency }}</span>
          <pl-currency-select [label]="f.currency" [(value)]="currency" />
        </div>
        <!-- INV-16: a linked one is worth units × price; its balance is not typed. -->
        @if (!linkedCreation()) {
          <pl-form-field
            [label]="f.initialBalance + ' (' + currency() + ')'"
            controlId="pocket-balance"
          >
            <input
              id="pocket-balance"
              type="text"
              inputmode="decimal"
              [class]="input + ' font-amount'"
              [value]="balance()"
              (input)="balance.set(value($event))"
            />
          </pl-form-field>
          @if (!isBalance) {
            <p class="-mt-2 text-sm text-muted">{{ f.initialBalanceHint }}</p>
          }
        }
      }
      <label class="flex min-h-11 items-center gap-3">
        <input
          type="checkbox"
          class="size-5 accent-brand"
          [checked]="includeInNetWorth()"
          (change)="includeInNetWorth.set(!includeInNetWorth())"
        />
        <span>{{ f.includeInNetWorth }}</span>
      </label>
      @if (error()) {
        <p class="rounded-2xl bg-expense-soft px-4 py-3 text-sm" role="alert">{{ error() }}</p>
      }
      <button plButton size="lg" type="button" [disabled]="saving()" (click)="save()">
        {{ pocket ? f.save : isBalance ? f.createBalance : f.create }}
      </button>
    </pl-sheet>
  `,
})
export class PocketFormSheet {
  protected readonly f = ACCOUNTS_TEXTS.pocketForm;
  protected readonly td = INVESTMENTS_TEXTS.termDeposit;
  protected readonly link = INVESTMENTS_TEXTS.link;
  private readonly investments = inject(InvestmentsStore);
  protected readonly input = INPUT_CLASS;
  private readonly data = inject<PocketFormData>(DIALOG_DATA);
  protected readonly pocket = this.data.pocket;
  private readonly store = inject(AccountsStore);
  private readonly ref = inject(DialogRef);
  private readonly plan = inject(PlanStore);
  private readonly injector = inject(Injector);
  protected readonly askAccount = !this.pocket && !this.data.accountId;
  /** The account balance: no name nor use; only its currency (new) or net worth (edit). */
  protected readonly isBalance = !!this.data.balance || this.pocket?.kind === 'AVAILABLE';
  protected readonly heading = this.isBalance
    ? this.pocket
      ? this.f.editBalanceTitle
      : this.f.balanceTitle
    : this.pocket
      ? this.f.editTitle
      : this.f.newTitle;

  /** PLN-07: "Inversión" carries the plan mark when the plan doesn't include it. */
  protected readonly kinds = computed<PlSegmentOption<PocketKind>[]>(() => {
    const block = this.investmentsBlock();
    return RESERVE_KINDS.map((value) => ({
      value,
      label: ACCOUNTS_TEXTS.pocketKinds[value],
      ...(value === 'INVESTMENT' && block
        ? {
            locked: true,
            badge: block.upgrade,
            lockedLabel: PLANS_TEXTS.gate.locked(block.upgrade),
          }
        : {}),
    }));
  });
  /** An investment pocket that already exists keeps its kind after a downgrade. */
  private readonly investmentsBlock = computed(() =>
    this.pocket?.kind === 'INVESTMENT' ? null : this.plan.block('investments'),
  );
  protected readonly accountOptions = computed<PlSelectOption[]>(() =>
    this.store.accounts().map((account) => ({
      value: account.id,
      label: account.name,
      icon: ACCOUNT_KIND_ICONS[account.kind],
      tone: account.color ?? 'transfer',
    })),
  );
  protected readonly accountId = signal<string | null>(this.data.accountId ?? null);

  protected readonly instruments: PlSelectOption<Instrument>[] = INSTRUMENTS.map((value) => ({
    value,
    label: ACCOUNTS_TEXTS.instruments[value],
  }));

  protected readonly name = signal(this.pocket?.name ?? '');
  protected readonly kind = signal<PocketKind>(
    this.pocket?.kind ?? (this.isBalance ? 'AVAILABLE' : this.initialKind()),
  );
  protected readonly currency = signal<Currency>(this.pocket?.currency ?? 'ARS');
  protected readonly instrument = signal<Instrument>(this.pocket?.instrument ?? 'MUTUAL_FUND');
  protected readonly balance = signal('0');
  protected readonly includeInNetWorth = signal(this.pocket?.includeInNetWorth ?? true);
  protected readonly termDeposit = signal<TermDepositDraft>(emptyTermDepositDraft());
  /** INV-07: a new one starts with automatic price; an existing manual one stays manual. */
  protected readonly holding = signal<HoldingDraft>(
    this.pocket ? { ...emptyHoldingDraft(), mode: 'MANUAL' } : emptyHoldingDraft(),
  );
  protected readonly linkedListing = signal<Listing | null>(null);
  protected readonly priced = computed(
    () => this.kind() === 'INVESTMENT' && PRICED_INSTRUMENTS.includes(this.instrument()),
  );
  /** A new investment with automatic price: created, linked and valued in one request. */
  protected readonly linkedCreation = computed(
    () => !this.pocket && this.priced() && this.holding().mode === 'AUTO',
  );
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);

  constructor() {
    const pocket = this.pocket;
    if (pocket?.kind === 'INVESTMENT' && pocket.instrument && pocket.instrument !== 'OTHER') {
      void this.investments.pocket(pocket.id).then(
        (investment) => {
          const terms = investment.pricing.termDeposit;
          if (terms) this.termDeposit.set(draftFromTerms(terms));
          this.linkedListing.set(investment.pricing.listing);
        },
        () => undefined,
      );
    }
  }

  /** The terms to save after the pocket, null to leave it by hand, or an error message. */
  private termsToSave(): { request: TermDepositRequest | null } | { error: string } {
    if (this.kind() !== 'INVESTMENT' || this.instrument() !== 'TERM_DEPOSIT')
      return { request: null };
    const draft = this.termDeposit();
    if (!draft.principal.trim() && !draft.tna.trim() && !draft.startDate && !draft.endDate) {
      return { request: null };
    }
    return termDepositRequest(draft);
  }

  private initialKind(): PocketKind {
    const kind = this.data.kind ?? 'SAVINGS';
    return kind === 'INVESTMENT' && this.plan.block('investments') ? 'SAVINGS' : kind;
  }

  protected showInvestmentsBlock(): void {
    const block = this.investmentsBlock();
    if (block) showPlanBlock(this.injector, block);
  }

  protected value(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  protected async save(): Promise<void> {
    // The API names an account balance itself ("Disponible").
    const name = createPocketRequestSchema.shape.name.safeParse(
      this.isBalance ? AVAILABLE_NAME : this.name(),
    );
    if (!name.success) return this.error.set(this.f.errors.name);
    const instrument = this.kind() === 'INVESTMENT' ? this.instrument() : null;
    const terms = this.termsToSave();
    if ('error' in terms) return this.error.set(terms.error);
    const holding = this.holdingToSave();
    if ('error' in holding) return this.error.set(holding.error);
    const pocket = this.pocket;
    if (pocket && this.isBalance) {
      await this.run(() =>
        this.store.updatePocket(pocket.id, { includeInNetWorth: this.includeInNetWorth() }),
      );
      return;
    }
    if (pocket) {
      await this.run(async () =>
        this.withTerms(
          await this.store.updatePocket(pocket.id, {
            name: name.data,
            kind: this.kind(),
            instrument,
            includeInNetWorth: this.includeInNetWorth(),
          }),
          terms.request,
          holding.request,
        ),
      );
      return;
    }
    const accountId = this.accountId();
    if (!accountId) return this.error.set(this.f.errors.account);
    if (this.linkedCreation()) {
      const linked = holdingCreate(this.holding());
      if ('error' in linked) return this.error.set(linked.error);
      await this.run(() =>
        this.store.createPocket(accountId, {
          name: name.data,
          kind: this.kind(),
          currency: this.currency(),
          instrument,
          includeInNetWorth: this.includeInNetWorth(),
          ...(linked.holding ? { holding: linked.holding } : {}),
        }),
      );
      return;
    }
    const balance = parseTypedAmount(this.balance() || '0');
    if (balance === undefined) return this.error.set(this.f.errors.balance);
    await this.run(async () =>
      this.withTerms(
        await this.store.createPocket(accountId, {
          name: name.data,
          kind: this.kind(),
          currency: this.currency(),
          instrument,
          initialBalance: balance,
          includeInNetWorth: this.includeInNetWorth(),
        }),
        terms.request,
        holding.request,
      ),
    );
  }

  /** The link to save after the pocket, null to leave it as it is, or an error message. */
  private holdingToSave(): { request: HoldingRequest | null } | { error: string } {
    // A linked one changes its instrument from its detail; a new type drops the link.
    const sameLink = this.linkedListing() && this.instrument() === this.pocket?.instrument;
    if (!this.priced() || sameLink) return { request: null };
    return holdingRequest(this.holding());
  }

  private async withTerms(
    pocket: Pocket,
    request: TermDepositRequest | null,
    holding: HoldingRequest | null = null,
  ): Promise<Pocket> {
    if (request) await this.investments.saveTermDeposit(pocket.id, request);
    if (holding) await this.investments.link(pocket.id, holding);
    return pocket;
  }

  private async run(action: () => Promise<Pocket>): Promise<void> {
    this.saving.set(true);
    this.error.set(null);
    try {
      this.ref.close(await action());
    } catch (error) {
      this.error.set(errorMessage(error));
    } finally {
      this.saving.set(false);
    }
  }
}
