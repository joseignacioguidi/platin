import { HttpStatus } from '@nestjs/common';
import type { Currency } from '@platin/domain';
import { AppException } from '../common/app-exception';
import type { Instrument, InstrumentType } from '../generated/prisma/client';

/**
 * INV-07: an investment links only to an active instrument of its own type and currency (an
 * inactive one can stay linked where it already was).
 */
export function assertLinkable(
  pocket: { instrument: InstrumentType | null; currency: Currency },
  instrument: Instrument | null,
  currentInstrumentId?: string | null,
): asserts instrument is Instrument {
  if (!instrument || (!instrument.active && currentInstrumentId !== instrument.id)) {
    throw AppException.notFound('Instrument not found');
  }
  if (pocket.instrument !== instrument.type) {
    throw new AppException(
      'INSTRUMENT_TYPE_MISMATCH',
      HttpStatus.UNPROCESSABLE_ENTITY,
      'The instrument is not of the investment type',
    );
  }
  if (pocket.currency !== instrument.currency) {
    throw new AppException(
      'INSTRUMENT_CURRENCY_MISMATCH',
      HttpStatus.UNPROCESSABLE_ENTITY,
      'The instrument is in another currency than the investment',
    );
  }
}
