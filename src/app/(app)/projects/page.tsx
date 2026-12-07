import type { Metadata } from "next";
import { Suspense } from "react";
import { z } from "zod";
import { ProjectsView, type ProjectScope } from "@/components/projects/projects-view";
import { PageSkeleton } from "@/components/ui/skeleton";
import { requireUser } from "@/lib/auth";
import { sessionActor } from "@/lib/crm/actor";
import { getItem, listItems, listProjects } from "@/lib/projects/service";

export const metadata: Metadata = { title: "Projects" };

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

export default function ProjectsPage({ searchParams }: PageProps<"/projects">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Projects searchParams={searchParams} />
    </Suspense>
  );
}

/**
 * `?project=` is a project's id, "mine" (open items assigned to the viewer) or
 * "all"; `?item=` opens an item beside the list (and picks its project when
 * none is given). `view`, `show` and `q` are the list's view, filter and search.
 */
async function Projects({ searchParams }: Pick<PageProps<"/projects">, "searchParams">) {
  const sp = await searchParams;
  const user = await requireUser();
  const asked = z.uuid().safeParse(one(sp.item));
  const [projects, detail] = await Promise.all([listProjects(), asked.success ? getItem(asked.data).catch(() => null) : null]);
  const wanted = one(sp.project) ?? detail?.projectId;
  const scope: ProjectScope = wanted === "mine" || wanted === "all" ? wanted : projects.some((p) => p.id === wanted) ? wanted! : (projects[0]?.id ?? "mine");
  const view = one(sp.view) === "board" ? "board" : "list";
  const show = one(sp.show) === "done" ? "done" : one(sp.show) === "all" ? "all" : "open";
  const q = one(sp.q)?.slice(0, 100) ?? "";
  // A board shows every stage, Done included; "mine" is always what's still open.
  const open = scope === "mine" ? true : view === "board" ? undefined : show === "open" ? true : show === "done" ? false : undefined;
  const items = await listItems(sessionActor(user), {
    projectId: scope === "mine" || scope === "all" ? undefined : scope,
    assigneeId: scope === "mine" ? "me" : undefined,
    open,
    q: q || undefined,
  });
  return <ProjectsView key={scope} projects={projects} scope={scope} view={view} show={show} q={q} items={items} detail={detail} />;
}
