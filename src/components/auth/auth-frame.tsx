import type { ReactNode } from "react";
import "server-only";
import { appLook, getWorkspace } from "@/lib/workspace";

/** The centered card every signed-out page uses, under the workspace's logo (Settings → Workspace) or its name. */
export async function AuthFrame({ workspace, title, description, children, footer }: { workspace?: string; title: string; description?: ReactNode; children: ReactNode; footer?: ReactNode }) {
  const { logo } = workspace ? appLook((await getWorkspace()).look) : { logo: null };
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-canvas px-4 py-12">
      <div className="w-full max-w-[380px]">
        {logo ? (
          // eslint-disable-next-line @next/next/no-img-element -- an uploaded image of unknown size, served as is
          <img src={logo} alt={workspace} className="mx-auto mb-6 h-8 w-auto max-w-full object-contain" />
        ) : workspace ? (
          <p className="mb-6 text-center text-[13px] font-semibold tracking-wide text-muted">{workspace}</p>
        ) : null}
        <div className="rounded-xl border border-line bg-surface p-6 shadow-default sm:p-7">
          <h1 className="text-[20px] font-semibold tracking-tight">{title}</h1>
          {description ? <p className="mt-1 text-[14px] text-muted">{description}</p> : null}
          <div className="mt-6">{children}</div>
        </div>
        {footer ? <div className="mt-5 text-center text-[13px] text-muted">{footer}</div> : null}
      </div>
    </main>
  );
}
