import type { Signal, Type } from '@angular/core';

/** How the state line reads: plain, linked (with the green dot) or asking for something. */
export type IntegrationTone = 'idle' | 'linked' | 'attention';

export interface IntegrationStatus {
  readonly text: string;
  readonly tone: IntegrationTone;
}

/**
 * The button of the row. `link` is the filled one and `unlink` the outlined one in red; the
 * label defaults to "Vincular" / "Desvincular".
 */
export interface IntegrationAction {
  readonly kind: 'link' | 'unlink';
  readonly label?: string;
  run(): unknown;
}

/**
 * AUTH-10, Integraciones: one app that loads movements for the user. The card renders a row per
 * item, so adding an app is adding a provider that implements this, not copying markup.
 */
export interface Integration {
  readonly id: string;
  readonly name: string;
  /** A logo in `/brand` (simple-icons, CC0), in the color that reads on its square. */
  readonly logo: string;
  /**
   * Tailwind classes for the square behind the logo: the app's color at 12 % for a solid mark
   * (Telegram), or the full color for a thin, white one (Mercado Pago).
   */
  readonly logoClass: string;
  /** Side of the logo in px; 20 unless a wide mark needs more. */
  readonly logoSize?: number;
  readonly benefits: readonly string[];
  /** False when the server does not have the app configured: the row hides. */
  readonly visible: Signal<boolean>;
  readonly status: Signal<IntegrationStatus>;
  /** `null` while there is nothing to press (a code on screen, a confirmation open). */
  readonly action: Signal<IntegrationAction | null>;
  readonly busy: Signal<boolean>;
  readonly error: Signal<string | null>;
  /** What else the app shows under its benefits (codes, lists, confirmations). */
  readonly detail?: Type<unknown>;
  link(): Promise<void>;
  unlink(): Promise<void>;
}
