import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseStripeAccounts } from "./accounts";
import { changeSubscriptionForm, newSubscriptionForm, per, toCents } from "./changes";
import { collected, discountShare, invoiceItems, monthlyAmount, netMonthly, nextCharge, paidOutsideStripe, perMonth, rollUpStatus, upcomingByLine } from "./rules";

describe("Stripe accounts from the environment", () => {
  it("reads one account per STRIPE_SECRET_KEY variable, named by its suffix", () => {
    const accounts = parseStripeAccounts({
      STRIPE_SECRET_KEY_B: "rk_live_b",
      STRIPE_SECRET_KEY_A: " rk_live_a ",
      STRIPE_ACCOUNT_LABEL_A: "CoRecruit and TalentScout",
      STRIPE_SECRET_KEY_EMPTY: "",
      STRIPE_WEBHOOK_SECRET: "whsec_x",
    });
    assert.deepEqual(accounts, [
      { id: "a", label: "CoRecruit and TalentScout", key: "rk_live_a" },
      { id: "b", label: "B", key: "rk_live_b" },
    ]);
  });

  it("keeps the single-key setup working as the default account", () => {
    assert.deepEqual(parseStripeAccounts({ STRIPE_SECRET_KEY: "rk_live_x" }), [{ id: "default", label: "Stripe", key: "rk_live_x" }]);
    assert.deepEqual(parseStripeAccounts({}), []);
  });

  it("labels an unlabeled account from its variable name", () => {
    assert.equal(parseStripeAccounts({ STRIPE_SECRET_KEY_THIRD_POOL: "k" })[0].label, "Third pool");
    assert.equal(parseStripeAccounts({ STRIPE_SECRET_KEY_THIRD_POOL: "k" })[0].id, "third_pool");
  });
});

describe("Stripe subscriptions as a monthly amount", () => {
  const item = (unit_amount: number | null, interval: "day" | "week" | "month" | "year", interval_count = 1, quantity: number | null = 1) => ({ quantity, price: { unit_amount, recurring: { interval, interval_count } } });

  it("normalizes each billing period to a month", () => {
    assert.equal(monthlyAmount([item(120_000, "year")]), 10_000);
    assert.equal(monthlyAmount([item(30_000, "month", 3)]), 10_000);
    assert.equal(monthlyAmount([item(10_000, "month")]), 10_000);
  });

  it("counts every 4 weeks as 13 payments a year", () => {
    assert.equal(perMonth({ interval: "week", interval_count: 4 }), 13 / 12);
    assert.equal(monthlyAmount([item(120_000, "week", 4)]), 130_000);
  });

  it("counts nothing for a metered price, even one with a unit amount", () => {
    assert.equal(monthlyAmount([{ quantity: 1, price: { unit_amount: 500, recurring: { interval: "month", interval_count: 1, usage_type: "metered" } } }, item(10_000, "month")]), 10_000);
  });

  it("multiplies by quantity, adds lines, and skips usage-based and one-time prices", () => {
    assert.equal(monthlyAmount([item(5_000, "month", 1, 3), item(1_000, "month"), item(null, "month"), { quantity: 1, price: { unit_amount: 99_900, recurring: null } }]), 16_000);
  });
});

describe("One billing status per client", () => {
  it("puts a payment problem ahead of a healthy subscription", () => {
    assert.equal(rollUpStatus(["active", "past_due", "canceled"]), "past_due");
    assert.equal(rollUpStatus(["canceled", "unpaid"]), "past_due");
  });

  it("falls through active, trial, paused, then canceled", () => {
    assert.equal(rollUpStatus(["canceled", "active", "trialing"]), "active");
    assert.equal(rollUpStatus(["trialing", "paused"]), "trialing");
    assert.equal(rollUpStatus(["paused", "canceled"]), "paused");
    assert.equal(rollUpStatus(["canceled", "incomplete_expired"]), "canceled");
  });

  it("calls a customer with no subscriptions a customer", () => {
    assert.equal(rollUpStatus([]), "customer");
  });
});

describe("Discounts and what was collected", () => {
  it("reads the discount off the latest invoice, as a share of its subtotal", () => {
    assert.equal(discountShare({ subtotal: 135_000, total_discount_amounts: [{ amount: 13_500 }] }), 0.1);
    assert.equal(discountShare({ subtotal: 100_000, total_discount_amounts: [{ amount: 20_000 }, { amount: 5_000 }] }), 0.25);
    assert.equal(netMonthly(146_250, 0.1), 131_625);
  });

  it("counts no discount when there's no invoice, no subtotal or none applied", () => {
    assert.equal(discountShare(null), 0);
    assert.equal(discountShare({ subtotal: 0, total_discount_amounts: [{ amount: 500 }] }), 0);
    assert.equal(discountShare({ subtotal: 50_000, total_discount_amounts: null }), 0);
  });

  it("never takes off more than the whole price", () => {
    assert.equal(discountShare({ subtotal: 10_000, total_discount_amounts: [{ amount: 25_000 }] }), 1);
    assert.equal(netMonthly(10_000, 1), 0);
  });

  it("counts a payment as what was captured, less refunds, and nothing for failed ones", () => {
    assert.equal(collected({ status: "succeeded", amount: 135_000, amount_captured: 135_000, amount_refunded: 0 }), 135_000);
    assert.equal(collected({ status: "succeeded", amount: 135_000, amount_refunded: 35_000 }), 100_000);
    assert.equal(collected({ status: "failed", amount: 135_000 }), 0);
    assert.equal(collected({ status: "pending", amount: 135_000 }), 0);
  });
});

describe("Subscription changes as Stripe forms", () => {
  it("starts a subscription on a price, failing outright when the first charge doesn't go through", () => {
    assert.deepEqual(newSubscriptionForm({ customer: "cus_1", lines: [{ price: "price_1", quantity: 2 }], collection: "charge_automatically", paymentMethod: "pm_1" }), {
      customer: "cus_1",
      "items[0][price]": "price_1",
      "items[0][quantity]": 2,
      collection_method: "charge_automatically",
      days_until_due: undefined,
      default_payment_method: "pm_1",
      trial_period_days: undefined,
      payment_behavior: "error_if_incomplete",
    });
  });

  it("bills a different amount with a one-off price on the same product and period", () => {
    const form = newSubscriptionForm({
      customer: "cus_1",
      lines: [{ price: "price_1", custom: { product: "prod_1", currency: "usd", unitAmount: 45_000, interval: "month", intervalCount: 1 }, quantity: 1 }],
      collection: "send_invoice",
      daysUntilDue: 14,
      trialDays: 30,
    });
    assert.equal(form["items[0][price]"], undefined);
    assert.equal(form["items[0][price_data][product]"], "prod_1");
    assert.equal(form["items[0][price_data][unit_amount]"], 45_000);
    assert.equal(form["items[0][price_data][recurring][interval]"], "month");
    assert.equal(form.days_until_due, 14);
    assert.equal(form.default_payment_method, undefined);
    assert.equal(form.trial_period_days, 30);
    assert.equal(form.payment_behavior, undefined);
  });

  it("changes a line in place and prorates only when a line changed", () => {
    const changed = changeSubscriptionForm({ lines: [{ id: "si_1", price: "price_2", quantity: 3 }], proration: "always_invoice", collection: "charge_automatically", paymentMethod: "pm_2" });
    assert.equal(changed["items[0][id]"], "si_1");
    assert.equal(changed["items[0][price]"], "price_2");
    assert.equal(changed.proration_behavior, "always_invoice");
    const paymentOnly = changeSubscriptionForm({ lines: [], proration: "always_invoice", collection: "charge_automatically", paymentMethod: null });
    assert.equal(paymentOnly.proration_behavior, undefined);
    // No method picked: the subscription falls back to the customer's default.
    assert.equal(paymentOnly.default_payment_method, "");
  });

  it("reads typed amounts as cents", () => {
    assert.equal(toCents("$1,250.5"), 125_050);
    assert.equal(toCents("99"), 9_900);
    assert.equal(toCents("12.345"), null);
    assert.equal(toCents("abc"), null);
    assert.equal(per("month", 3), "/3 months");
    assert.equal(per("year"), "/year");
  });
});

describe("The next charge of a subscription", () => {
  const monthly = { interval: "month" as const, interval_count: 1 };
  const base = { status: "active", periodEnd: 2_000, trial_end: null, cancel_at: null, cancel_at_period_end: false, discountShare: 0, items: [{ quantity: 2, price: { unit_amount: 5_000, recurring: monthly } }] };

  it("is the end of the period, for the fixed lines after the discount", () => {
    assert.deepEqual(nextCharge(base), { at: 2_000, amount: 10_000, partial: false });
    assert.deepEqual(nextCharge({ ...base, discountShare: 0.25 }), { at: 2_000, amount: 7_500, partial: false });
  });

  it("is the end of the trial while trialing", () => {
    assert.equal(nextCharge({ ...base, status: "trialing", trial_end: 1_500 })?.at, 1_500);
  });

  it("is nothing when it's paused, ended, unpaid or cancels first", () => {
    for (const status of ["paused", "canceled", "unpaid", "incomplete"]) assert.equal(nextCharge({ ...base, status }), null);
    assert.equal(nextCharge({ ...base, cancel_at_period_end: true }), null);
    assert.equal(nextCharge({ ...base, cancel_at: 2_000 }), null);
    assert.equal(nextCharge({ ...base, cancel_at: 5_000 })?.at, 2_000);
    assert.equal(nextCharge({ ...base, periodEnd: null }), null);
  });

  it("is nothing while payment collection is paused, unless it resumes first", () => {
    assert.equal(nextCharge({ ...base, pause_collection: { resumes_at: null } }), null);
    assert.equal(nextCharge({ ...base, pause_collection: { resumes_at: 3_000 } }), null);
    assert.equal(nextCharge({ ...base, pause_collection: { resumes_at: 1_500 } })?.at, 2_000);
  });

  it("says when usage-based lines aren't in the amount", () => {
    const metered = { quantity: 1, price: { unit_amount: 10, recurring: { ...monthly, usage_type: "metered" } } };
    assert.deepEqual(nextCharge({ ...base, items: [...base.items, metered] }), { at: 2_000, amount: 10_000, partial: true });
    assert.deepEqual(nextCharge({ ...base, items: [metered] }), { at: 2_000, amount: null, partial: true });
  });
});

describe("What an invoice was for", () => {
  const names = new Map([
    ["prod_pro", "Pro"],
    ["prod_seats", "Extra seats"],
  ]);

  it("names each product once, from either API version, with its quantity", () => {
    const lines = [
      { description: "1 × Pro (at $50.00 / month)", quantity: 1, price: { product: "prod_pro" } },
      { description: "Remaining time on Pro after 3 Dec", quantity: 1, pricing: { price_details: { product: "prod_pro" } } },
      { description: "3 × Extra seats (at $10.00 / month)", quantity: 3, pricing: { price_details: { product: "prod_seats" } } },
    ];
    assert.deepEqual(invoiceItems(lines, names), ["Pro", "Extra seats × 3"]);
  });

  it("falls back to a line's own description, without Stripe's quantity and price", () => {
    assert.deepEqual(invoiceItems([{ description: "Onboarding workshop" }, { description: "2 × Retired plan (at $5.00 / month)", price: { product: "prod_gone" } }, { description: "" }], names), ["Onboarding workshop", "Retired plan"]);
    assert.deepEqual(invoiceItems([], names), []);
  });
});

describe("The next charge or invoice per product line", () => {
  const item = (name: string, unit_amount: number | null, usage_type?: string) => ({ name, quantity: 1, price: { unit_amount, recurring: { interval: "month" as const, interval_count: 1, usage_type } } });
  const sub = (items: ReturnType<typeof item>[], over: Partial<{ status: string; periodEnd: number; discountShare: number; cancel_at_period_end: boolean }> = {}) => ({
    status: "active",
    periodEnd: 2_000,
    trial_end: null,
    cancel_at: null,
    cancel_at_period_end: false,
    discountShare: 0,
    currency: "usd",
    items,
    ...over,
  });
  const none = { subscriptions: [], scheduled: [], unpaid: [] };

  it("splits one subscription between the lines its products belong to, at its discount", () => {
    const out = upcomingByLine([{ ...none, subscriptions: [sub([item("ThirdPool Advanced", 100_000), item("CoRecruit", 50_000), item("Office rental", 9_900)], { discountShare: 0.1 })] }], 1_000);
    assert.deepEqual(out, {
      ThirdPool: { at: 2_000, amount: 90_000, currency: "usd", kind: "subscription", partial: false, overdue: false },
      CoRecruit: { at: 2_000, amount: 45_000, currency: "usd", kind: "subscription", partial: false, overdue: false },
    });
  });

  it("leaves out subscriptions that bill nothing more", () => {
    assert.deepEqual(upcomingByLine([{ ...none, subscriptions: [sub([item("VRA", 100)], { status: "canceled" }), sub([item("VRA", 100)], { cancel_at_period_end: true })] }], 1_000), {});
  });

  it("takes the earliest across customers: an unpaid invoice ahead of the renewal, a scheduled start when nothing runs yet", () => {
    const out = upcomingByLine(
      [
        { ...none, subscriptions: [sub([item("TalentScout Pro", 20_000)])], unpaid: [{ at: 500, dated: true, dueDate: 500, remaining: 21_500, currency: "usd", lines: [{ name: "TalentScout Pro", amount: 20_000 }] }] },
        { ...none, scheduled: [{ at: 5_000, currency: "usd", items: [item("HiringCenter", 30_000), item("HiringCenter texts", 2, "metered")] }] },
      ],
      1_000,
    );
    assert.deepEqual(out.TalentScout, { at: 500, amount: 21_500, currency: "usd", kind: "invoice", partial: false, overdue: true });
    assert.deepEqual(out.HiringCenter, { at: 5_000, amount: 30_000, currency: "usd", kind: "scheduled", partial: true, overdue: false });
  });

  it("gives each line its own lines of an invoice that covers several, and skips paid ones", () => {
    const lines = [
      { name: "CoRecruit", amount: 50_000 },
      { name: "VRA", amount: 70_000 },
      { name: "Setup fee", amount: 5_000 },
    ];
    const out = upcomingByLine([{ ...none, unpaid: [{ at: 3_000, dated: true, dueDate: 3_000, remaining: 125_000, currency: "usd", lines }, { at: 100, dated: true, dueDate: 100, remaining: 0, currency: "usd", lines }] }], 1_000);
    assert.equal(out.CoRecruit?.amount, 50_000);
    assert.equal(out.VRA?.amount, 70_000);
    assert.equal(out.VRA?.overdue, false);
  });

  it("never calls a draft overdue, even one with only the day it was made", () => {
    const out = upcomingByLine([{ ...none, unpaid: [{ at: 100, dated: false, dueDate: null, remaining: 9_000, currency: "usd", lines: [{ name: "VRA", amount: 9_000 }] }] }], 1_000);
    assert.deepEqual(out.VRA, { at: 100, amount: 9_000, currency: "usd", kind: "invoice", partial: false, overdue: false, undated: true });
  });
});

describe("Payments recorded outside Stripe", () => {
  const invoice = { id: "in_1", status: "paid", currency: "usd", created: 100, amount_paid: 50_000, status_transitions: { paid_at: 200 } };
  const payment = (id: string, type: string, amount: number, status = "paid") => ({ id, status, amount_paid: status === "paid" ? amount : null, amount_requested: amount, currency: "usd", created: 150, status_transitions: { paid_at: 300 }, payment: { type } });

  it("finds nothing on an invoice paid by card", () => {
    assert.deepEqual(paidOutsideStripe(invoice), []);
    assert.deepEqual(paidOutsideStripe({ ...invoice, payments: { data: [payment("inpay_1", "payment_intent", 50_000)] } }), []);
  });

  it("takes the whole invoice when it was marked paid out of band", () => {
    assert.deepEqual(paidOutsideStripe({ ...invoice, paid_out_of_band: true }), [{ id: "in_1:off-stripe", invoice: "in_1", customer: null, amount: 50_000, currency: "usd", paidAt: 200 }]);
    assert.deepEqual(paidOutsideStripe({ ...invoice, status: "open", paid_out_of_band: true }), []);
  });

  it("takes what Stripe says was paid off Stripe, for part of an invoice", () => {
    assert.deepEqual(paidOutsideStripe({ ...invoice, customer: "cus_1", status: "open", amount_paid_off_stripe: 20_000 }), [{ id: "in_1:off-stripe", invoice: "in_1", customer: "cus_1", amount: 20_000, currency: "usd", paidAt: 200 }]);
  });

  it("adds what a cut-short payments list leaves out, from what Stripe says was paid off Stripe", () => {
    const payments = { data: [payment("inpay_a", "payment_record", 15_000)], has_more: true };
    assert.deepEqual(
      paidOutsideStripe({ ...invoice, amount_paid_off_stripe: 40_000, payments }).map((p) => [p.id, p.amount, p.paidAt]),
      [
        ["inpay_a", 15_000, 300],
        ["in_1:off-stripe", 25_000, 200],
      ],
    );
  });

  it("takes what no charge paid on a paid invoice whose payments are all listed, when Stripe says nothing else", () => {
    // An account that lists payments but has neither paid_out_of_band nor amount_paid_off_stripe.
    assert.deepEqual(
      paidOutsideStripe({ ...invoice, payments: { data: [payment("inpay_card", "payment_intent", 10_000, "canceled")], has_more: false } }).map((p) => [p.id, p.amount]),
      [["in_1:off-stripe", 50_000]],
    );
    assert.deepEqual(paidOutsideStripe({ ...invoice, payments: { data: [payment("inpay_card", "payment_intent", 50_000)], has_more: false } }), []);
    // Only a paid invoice: an open one's payments may simply not have come in.
    assert.deepEqual(paidOutsideStripe({ ...invoice, status: "open", amount_paid: 0, payments: { data: [], has_more: false } }), []);
  });

  it("lists each recorded payment, leaving out card payments and ones not paid", () => {
    const payments = { data: [payment("inpay_card", "payment_intent", 10_000), payment("inpay_a", "payment_record", 15_000), payment("inpay_b", "payment_record", 25_000), payment("inpay_c", "payment_record", 5_000, "canceled")] };
    assert.deepEqual(
      paidOutsideStripe({ ...invoice, paid_out_of_band: true, amount_paid_off_stripe: 40_000, payments }).map((p) => [p.id, p.amount, p.paidAt]),
      [
        ["inpay_a", 15_000, 300],
        ["inpay_b", 25_000, 300],
      ],
    );
  });
});
