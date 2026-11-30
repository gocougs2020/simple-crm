import type { ClientContract } from "@/lib/crm/records";
import type { ProductFamily } from "@/lib/product-rules";
import { stripeConfigured } from "@/lib/stripe";
import { clientBilling } from "@/lib/stripe/client-billing";
import { ProductLinesCard } from "./product-tag";

/**
 * The Products card with what Stripe bills next for each product line. It
 * reads the same billing the billing card does (one lookup for both), in its
 * own Suspense boundary: until Stripe answers, the page shows the card
 * without the charges.
 */
export async function ProductsCard({ clientId, lines, contracts, syncedAt }: { clientId: string; lines: ProductFamily[]; contracts: ClientContract[]; syncedAt: Date | null }) {
  // No lines, no rows: nothing to ask Stripe for.
  if (!stripeConfigured()) return <ProductLinesCard clientId={clientId} lines={lines} contracts={contracts} upcoming={null} />;
  if (!lines.length) return <ProductLinesCard clientId={clientId} lines={lines} contracts={contracts} upcoming={{}} />;
  const { upcoming, failed, more } = await clientBilling(clientId, syncedAt?.getTime() ?? null);
  // A customer Stripe didn't answer for (or one past the limit) may hold a line's billing: don't claim there's none.
  return <ProductLinesCard clientId={clientId} lines={lines} contracts={contracts} upcoming={upcoming} unread={failed + more > 0} />;
}
