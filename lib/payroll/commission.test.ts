import { describe, expect, it } from "vitest";
import { Money, Rate } from "@/lib/money";
import { equalShare, serviceCommission } from "./commission";

// Plan 04b, U4: price without VAT, after discount × share × rate, rounded once.
describe("serviceCommission", () => {
  const rate = Rate.parse("15");

  it("an usta alone on a service earns his rate on its net price", () => {
    const netPrice = Money.parse("240.00");
    expect(serviceCommission({ netPrice, rate, share: null, ustas: 1 }).toDb()).toBe("36.00");
  });

  it("a discount lowers the price, and so the commission", () => {
    // 240.00 with a 10% discount: 216.00 net.
    const netPrice = Money.parse("240.00").sub(Money.parse("240.00").mulRate(Rate.parse("10")));
    expect(serviceCommission({ netPrice, rate, share: null, ustas: 1 }).toDb()).toBe("32.40");
  });

  it("the admin's split gives each usta his share", () => {
    const netPrice = Money.parse("199.99");
    // 199.99 × 70% × 15% = 20.99895; 199.99 × 30% × 15% = 8.99955.
    expect(serviceCommission({ netPrice, rate, share: Rate.parse("70"), ustas: 2 }).toDb()).toBe(
      "21.00",
    );
    expect(serviceCommission({ netPrice, rate, share: Rate.parse("30"), ustas: 2 }).toDb()).toBe(
      "9.00",
    );
  });

  it("without a split the ustas share equally", () => {
    // 100.00 × 15% / 3 = 5.00.
    const netPrice = Money.parse("100.00");
    expect(serviceCommission({ netPrice, rate, share: null, ustas: 3 }).toDb()).toBe("5.00");
  });
});

describe("equalShare", () => {
  it("is 100 / n, cut to hundredths", () => {
    expect(equalShare(2).toDb()).toBe("50.00");
    expect(equalShare(3).toDb()).toBe("33.33");
    expect(equalShare(1).toDb()).toBe("100.00");
  });
});
