import { ChangeDetectionStrategy, Component, computed, inject, input, model } from '@angular/core';
import type {
  CreatePocketRequest,
  HoldingRequest,
  Instrument,
  InstrumentResult,
  Listing,
} from '@platin/contracts';
import { Currency, marketValue, Money, priceBase } from '@platin/domain';
import {
  HideAmounts,
  moneyText,
  parseTypedAmount,
  PlMoney,
  PlSegmented,
  PlSegmentOption,
} from '@platin/web-ui';
import { FormField, INPUT_CLASS } from '../../core/forms/form-field';
import { formatRate, parseTypedUnits } from './investment-format';
import { InstrumentPicker } from './instrument-picker';
import { INVESTMENTS_TEXTS } from './investments.texts';

/**
 * The instrument types the app can price (ADR 0040, 0042): funds, CEDEARs, stocks, crypto,
 * bonds and ONs.
 */
export const PRICED_INSTRUMENTS: readonly Instrument[] = [
  'CEDEAR',
  'STOCK',
  'MUTUAL_FUND',
  'CRYPTO',
  'BOND',
  'CORPORATE_BOND',
];

export interface HoldingDraft {
  mode: 'AUTO' | 'MANUAL';
  /** A search result carries its price (INV-15); an existing link, only the listing. */
  listing: InstrumentResult | Listing | null;
  /** Units it has today, as typed. */
  units: string;
  /** INV-16: "Cuánto pagaste", as typed (only when it is created). */
  cost: string;
}

export const emptyHoldingDraft = (): HoldingDraft => ({
  mode: 'AUTO',
  listing: null,
  units: '',
  cost: '',
});

/** The last price of the chosen instrument, when the search brought one. */
function listingPrice(draft: HoldingDraft): string | null {
  return draft.listing && 'price' in draft.listing ? draft.listing.price : null;
}

/** INV-16: units × last price of the draft, or null without units or price. */
export function draftValue(draft: HoldingDraft, currency: Currency): Money | null {
  const price = listingPrice(draft);
  const units = parseTypedUnits(draft.units);
  if (!draft.listing || !price || !units) return null;
  return marketValue(units, price, currency, priceBase(draft.listing.type));
}

/**
 * INV-16: the holding of POST /accounts/:id/pockets, null for "Lo sigo a mano", or an error.
 * Without a price, what was paid is required (COST_REQUIRED).
 */
export function holdingCreate(
  draft: HoldingDraft,
): { holding: CreatePocketRequest['holding'] | null } | { error: string } {
  if (draft.mode === 'MANUAL') return { holding: null };
  const t = INVESTMENTS_TEXTS.link;
  if (!draft.listing) return { error: t.choose };
  const units = parseTypedUnits(draft.units);
  if (units === undefined) return { error: INVESTMENTS_TEXTS.units.invalid };
  if (!/[1-9]/.test(units)) return { error: t.positiveUnits };
  const cost = draft.cost.trim() ? parseTypedAmount(draft.cost) : undefined;
  if (draft.cost.trim() && !cost) return { error: t.invalidCost };
  if (!cost && !listingPrice(draft)) return { error: t.costNeeded };
  return { holding: { instrumentId: draft.listing.id, units, ...(cost ? { cost } : {}) } };
}

/** The request for PUT /pockets/:id/holding, null for "Lo sigo a mano", or an error. */
export function holdingRequest(
  draft: HoldingDraft,
): { request: HoldingRequest | null } | { error: string } {
  if (draft.mode === 'MANUAL') return { request: null };
  if (!draft.listing) return { error: INVESTMENTS_TEXTS.link.choose };
  const units = parseTypedUnits(draft.units || '0');
  if (units === undefined) return { error: INVESTMENTS_TEXTS.units.invalid };
  return { request: { instrumentId: draft.listing.id, initialUnits: units } };
}

/**
 * INV-07 / INV-16: automatic price (instrument and units) or "Lo sigo a mano". When it is created
 * (`creating`), it also asks "Cuánto pagaste" and shows today's value: the balance is not typed.
 */
@Component({
  selector: 'pl-holding-fields',
  imports: [PlSegmented, InstrumentPicker, FormField, PlMoney],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-4' },
  template: `
    <div class="flex flex-col gap-1.5">
      <pl-segmented
        [label]="t.title"
        [options]="modes"
        [value]="draft().mode"
        (valueChange)="setMode($event)"
      />
      @if (draft().mode === 'MANUAL') {
        <p class="text-sm text-muted">{{ t.manualHint }}</p>
      }
    </div>
    @if (draft().mode === 'AUTO') {
      <pl-instrument-picker
        [type]="type()"
        [currency]="currency()"
        [selected]="draft().listing"
        (selectedChange)="setListing($event)"
      />
      <pl-form-field [label]="t.initialUnits(unitsName())" controlId="holding-units">
        <input
          id="holding-units"
          type="text"
          inputmode="decimal"
          autocomplete="off"
          [class]="input + ' font-amount'"
          [value]="draft().units"
          (input)="setUnits($event)"
        />
      </pl-form-field>
      @if (creating()) {
        <pl-form-field
          [label]="hasPrice() ? t.cost(currency()) : t.costRequired(currency())"
          controlId="holding-cost"
        >
          <input
            id="holding-cost"
            type="text"
            inputmode="decimal"
            autocomplete="off"
            [class]="input + ' font-amount'"
            [value]="draft().cost"
            (input)="setCost($event)"
          />
        </pl-form-field>
        <p class="-mt-2 text-sm text-muted">{{ hasPrice() ? t.costHint : t.costNeeded }}</p>
        @if (value(); as today) {
          <div class="flex flex-col gap-0.5 rounded-2xl bg-field px-4 py-3" aria-live="polite">
            <span class="text-sm text-muted">{{ t.valueToday }}</span>
            <pl-money
              class="text-2xl font-semibold"
              [amount]="today.toString()"
              [currency]="currency()"
            />
            @if (yieldText(); as text) {
              <span class="font-amount text-sm" [class.text-brand-strong]="!negative()">{{
                text
              }}</span>
            }
            <span class="text-xs text-muted">{{ t.valueTodayHint }}</span>
          </div>
        }
      } @else if (draft().listing) {
        <p class="text-sm text-muted">{{ t.linkValues }}</p>
      }
    }
  `,
})
export class HoldingFields {
  protected readonly t = INVESTMENTS_TEXTS.link;
  protected readonly input = INPUT_CLASS;
  readonly type = input.required<Instrument>();
  readonly currency = input.required<Currency>();
  readonly draft = model.required<HoldingDraft>();
  /** A new investment: asks what was paid and shows today's value (INV-16). */
  readonly creating = input(false);
  private readonly hideAmounts = inject(HideAmounts);

  protected readonly hasPrice = computed(
    () => !this.draft().listing || !!listingPrice(this.draft()),
  );
  protected readonly value = computed(() => draftValue(this.draft(), this.currency()));
  private readonly yieldAmount = computed(() => {
    const value = this.value();
    const cost = parseTypedAmount(this.draft().cost);
    return value && cost ? value.subtract(Money.of(cost, this.currency())) : null;
  });
  protected readonly negative = computed(() => this.yieldAmount()?.isNegative() ?? false);
  /** "Rendimiento −$ 339.800 (−20,9 %)" when what was paid is loaded. */
  protected readonly yieldText = computed(() => {
    const amount = this.yieldAmount();
    const cost = parseTypedAmount(this.draft().cost);
    if (!amount || !cost || !Money.of(cost, this.currency()).isPositive()) return null;
    const sign = amount.isNegative() ? '−' : '+';
    const text = moneyText(
      amount.toString().replace('-', ''),
      this.currency(),
      this.hideAmounts.hidden(),
    );
    const rate = amount.amount.dividedBy(cost).toFixed(4);
    return this.t.yieldToday(`${sign}${text}`, formatRate(rate));
  });

  protected readonly modes: PlSegmentOption<HoldingDraft['mode']>[] = [
    { value: 'AUTO', label: INVESTMENTS_TEXTS.link.title },
    { value: 'MANUAL', label: INVESTMENTS_TEXTS.link.manual },
  ];
  protected readonly unitsName = computed(() => INVESTMENTS_TEXTS.units.names[this.type()]);

  protected setMode(mode: HoldingDraft['mode']): void {
    this.draft.update((draft) => ({ ...draft, mode }));
  }

  protected setListing(listing: InstrumentResult | Listing | null): void {
    this.draft.update((draft) => ({ ...draft, listing }));
  }

  protected setUnits(event: Event): void {
    const units = (event.target as HTMLInputElement).value;
    this.draft.update((draft) => ({ ...draft, units }));
  }

  protected setCost(event: Event): void {
    const cost = (event.target as HTMLInputElement).value;
    this.draft.update((draft) => ({ ...draft, cost }));
  }
}
