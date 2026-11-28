import { Rate, type Money } from "@/lib/money";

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

/** Each usta's share in percent while a service has no split, for display: 100 / n. */
export function equalShare(ustas: number): Rate {
  const hundredths = 100_00n / BigInt(Math.max(1, ustas));
  return Rate.parse(`${hundredths / 100n}.${String(hundredths % 100n).padStart(2, "0")}`);
}
