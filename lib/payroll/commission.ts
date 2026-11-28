import type { Money, Rate } from "@/lib/money";

/**
 * U4: price without VAT, after discount × the usta's share × his rate, one rounding. With
 * no split set, the ustas share equally.
 */
export function serviceCommission(input: {
  netPrice: Money;
  rate: Rate;
  share: Rate | null;
  ustas: number;
}): Money {
  return input.share
    ? input.netPrice.mulRates([input.share, input.rate])
    : input.netPrice.mulRates([input.rate], input.ustas);
}
