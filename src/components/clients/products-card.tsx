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
  const upcoming = !stripeConfigured() ? null : lines.length ? (await clientBilling(clientId, syncedAt?.getTime() ?? null)).upcoming : {};
  return <ProductLinesCard clientId={clientId} lines={lines} contracts={contracts} upcoming={upcoming} />;
}
