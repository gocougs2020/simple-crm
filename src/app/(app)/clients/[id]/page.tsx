import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { currentRecordId } from "@/lib/crm/merged";
import { Suspense } from "react";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { Composer } from "@/components/activity/composer";
import { RecordConversation, RecordViewSwitch } from "@/components/conversations/record-view";
import { getConversation } from "@/lib/conversations/unified";
import { RecordSummary } from "@/components/records/record-summary";
import { Timeline } from "@/components/activity/timeline";
import { BillingCard } from "@/components/clients/billing-card";
import { CategoryActions, CategoryBadge, HealthBadge } from "@/components/clients/client-controls";
import { PerformanceCard } from "@/components/clients/client-panels";
import { ProductLinesCard } from "@/components/clients/product-tag";
import { ProductsCard } from "@/components/clients/products-card";
import { ClientPeopleCard } from "@/components/clients/client-people";
import { StageBar } from "@/components/clients/client-controls";
import { DynamicMarker } from "@/components/dynamic-marker";
import { CallButton } from "@/components/phone/contact-actions";
import { FilesCard } from "@/components/files/files-panel";
import { ClientDetails, OrganizationCard } from "@/components/records/details";
import { RecordBody, RecordHeader } from "@/components/records/record-header";
import { PageSkeleton, Skeleton } from "@/components/ui/skeleton";
import { recordTimeline } from "@/lib/crm/activities";
import { clientPeople, contractsOf, getClient, metricsOf, otherOrganizationsOfClient } from "@/lib/crm/records";
import { personName } from "@/lib/format";

export async function generateMetadata({ params }: PageProps<"/clients/[id]">): Promise<Metadata> {
  const { id } = await params;
  const row = z.uuid().safeParse(id).success ? await getClient(id) : null;
  return { title: row?.client.name ?? "Client" };
}

export default function ClientPage({ params, searchParams }: PageProps<"/clients/[id]">) {
  return (
    <>
      <DynamicMarker />
      <Suspense fallback={<PageSkeleton />}>
        <Client params={params} searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function Client({ params, searchParams }: Pick<PageProps<"/clients/[id]">, "params" | "searchParams">) {
  const { id } = await params;
  // The activity timeline unless they switched to the conversation with everyone at the client.
  const view = (await searchParams).view === "conversation" ? "conversation" : "activity";
  if (!z.uuid().safeParse(id).success) notFound();
  const row = await getClient(id);
  if (!row) {
    // A link to a record that was merged away opens the one it was merged into.
    const current = await currentRecordId("client", id);
    if (current !== id) redirect(`/clients/${current}`);
    notFound();
  }
  const { client, person, organization } = row;
  const c = client.category;
  // Their own private mail with this record is on the timeline, for them alone.
  const viewer = await requireUser();
  const [tl, metrics, associated, alsoTied, contracts, conversation] = await Promise.all([
    recordTimeline("client", id, viewer.id),
    metricsOf(id),
    clientPeople(client),
    otherOrganizationsOfClient(id),
    contractsOf(id),
    view === "conversation" ? getConversation({ kind: "c", id }, viewer.id) : null,
  ]);
  // Everyone a call, email, text or meeting from this page can be with: the contact, then decision makers, then everyone else.
  const contacts = associated.map(({ person: p, source }) => ({
    personId: p.id,
    name: personName(p),
    email: p.email,
    phone: p.phone,
    textOptedOut: !!p.textOptOutAt,
    detail: source === "contact" ? ["Contact", p.title].filter(Boolean).join(", ") : p.title,
    starred: p.decisionMaker,
  }));

  return (
    <>
      <RecordHeader
        entity="client"
        id={id}
        title={client.name}
        archived={!!client.archivedAt}
        badge={
          <>
            <CategoryBadge category={c} />
            {c === "current" ? <HealthBadge health={client.health} /> : null}
          </>
        }
        sub={
          person ? (
            <Link href={`/people/${person.id}`} className="rounded-sm hover:text-primary hover:underline">
              {personName(person)}
            </Link>
          ) : null
        }
        actions={
          <span className="flex items-center gap-2">
            {person ? <CallButton target={{ name: personName(person), phone: person.phone, personId: person.id, clientId: id }} /> : organization ? <CallButton target={{ name: organization.name, phone: organization.phone, organizationId: organization.id, clientId: id }} /> : null}
            <CategoryActions clientId={id} name={client.name} category={c} />
          </span>
        }
      />
      <div className="border-b border-line pt-3">
        <StageBar clientId={id} stageId={client.stageId} category={c} stageChangedAt={client.stageChangedAt} />
      </div>
      <RecordBody
        side={
          <>
            {/* Each product line with its next charge and contracts. The charges come from Stripe, so they stream in. */}
            <Suspense fallback={<ProductLinesCard clientId={id} lines={client.productLines} contracts={contracts} />}>
              <ProductsCard clientId={id} lines={client.productLines} contracts={contracts} syncedAt={client.stripeSyncedAt} />
            </Suspense>
            <ClientDetails client={client} person={person} organization={organization} />
            <ClientPeopleCard
              clientId={id}
              organizationName={organization?.name ?? null}
              people={associated.map(({ person: p, source }) => ({ id: p.id, name: personName(p), title: p.title, email: p.email, decisionMaker: p.decisionMaker, source }))}
            />
            {/* Organizations kept from clients merged into this one: their people are this client's people too. */}
            {alsoTied.map((org) => (
              <OrganizationCard key={org.id} org={org} title="Also tied to" />
            ))}
            {/* Billing shows on every client, prospects included: someone can be paying for one product while being sold another. */}
            <Suspense fallback={<Skeleton className="h-28 rounded-xl" />}>
              <BillingCard clientId={id} syncedAt={client.stripeSyncedAt} suggest={person?.email ?? organization?.name ?? client.name} />
            </Suspense>
            {/* Only once numbers exist (logged through the API or the agent): an empty card earns no space. */}
            {metrics.length ? <PerformanceCard clientId={id} metrics={metrics} readOnly={c !== "current"} /> : null}
            <FilesCard files={tl.files} emailFiles={tl.emailFiles} links={{ clientId: id, personId: client.personId, organizationId: client.organizationId }} />
          </>
        }
      >
        <RecordSummary entity="client" id={id} summary={client.summary} summaryAt={client.summaryAt} />
        <RecordViewSwitch view={view} />
        {conversation ? (
          <RecordConversation conversation={conversation} />
        ) : (
          <>
            <Composer links={{ clientId: id }} recipient={contacts.find((c) => c.personId === client.personId) ?? contacts[0] ?? null} contacts={contacts} />
            <Timeline
              lastContactAt={tl.lastContactAt}
              planned={tl.planned}
              pinned={tl.pinned}
              past={tl.past} hasMore={tl.hasMore} counts={tl.counts}
              context={{ type: "client", id, category: c }}
              fileLinks={{ clientId: id, personId: client.personId, organizationId: client.organizationId }}
              files={tl.files}
              emptyHint={c === "prospective" ? "Calls, emails and notes with this prospect show up here, along with every stage change." : "Every interaction, email, billing change and stage move with this client shows up here."}
            />
          </>
        )}
      </RecordBody>
    </>
  );
}
