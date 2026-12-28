import Link from "next/link";
import { redirect } from "next/navigation";
import { cookies, headers } from "next/headers";
import { LAST_ACCOUNT_COOKIE, PREV_ACCOUNT_COOKIE, decodeLastAccount, decodePrevAccount, priorSessionMatches } from "@/lib/secondAccount";
import { DelegateToPanel } from "../DelegateToPanel";
import { auth, currentUser } from "@clerk/nextjs/server";
import { classifyApproveClient, type ApproveClient } from "@/lib/approveClientClass";
import { EMAIL_LINK_SOURCE_PARAM, EMAIL_LINK_SOURCE_VALUE } from "@/lib/approvalNotifyCopy";
import { BANNER_LINK_SOURCE_VALUE } from "@/lib/approvalPending";
import { describeApproval, peekApprovalParams, approvalFileKind, approvalFileId, APPROVAL_PARAMS, type ApprovalPayload, type ApprovalSearchParams } from "@/lib/approvalLinks";
import { DRIVE_FILE_KINDS, ACTIVE_DRIVE_FILE_KINDS } from "@/lib/driveFileKinds";
import { markApprovalRequestOpened, getApprovalRequestResourceName } from "@/lib/approvalRequests";
import { captureServerEvent } from "@/lib/posthogServer";
import { approveMagicLink, resolveApprovalLink } from "../actions";
import { ApproveSubmitButton } from "./ApproveSubmitButton";
import { SignOutAndReturn } from "./SignOutAndReturn";
import { DriveAccessGate } from "./DriveAccessGate";
import { FileApprovalFlow } from "./FileApprovalFlow";
import { driveTreeFlagOn } from "@/lib/featureFlags";
import { clerkPrimaryEmail } from "@/lib/clerkPrimaryEmail";
import { driveTreeConfigured, usesDriveTree } from "@/lib/driveTreeUse";
import { checkGoogleAccess } from "@/app/dashboard/googleAccess";
import { ApprovedSettling } from "./ApprovedSettling";
import { profileDashboardHref } from "@/lib/profileSlugs";

/* ─── Magic-link approval page (connector-growth Phase C) ────────────────
   Reached from a signed deep link embedded in an agent's denial (or minted
   by the request_access tool). Shows exactly one grant and applies it only
   on explicit confirmation by the owning, signed-in user. The dashboard
   route group is Clerk-protected, so a signed-out visitor signs in first.

   Links are DETERMINISTIC and PERMANENT (2026-08-25): the same request
   always produces the same URL, so a retrying agent re-emits one link
   instead of minting a new one per attempt. There is no expiry and no
   single-use — both only ever produced dead ends, and neither protected
   anything the Clerk session + live proxy-key ownership check does not.
   Replay safety is grant-level: an already-active grant writes nothing.

   Sheets/docs grants run picker-first (FileApprovalFlow): the page verifies
   the Google-side drive.file grant on load, and when it's missing the user
   picks the file in Google's Picker BEFORE anything is approved — the pick
   is what registers Google access and confirms the file's identity. */

/** Coarse client classification for the open event.
 *
 * `approval_link_opened` is captured server-side, so it carries no browser
 * user agent and every open looked identical in analytics. Measured against
 * client-side pageviews, ~23% of approve-page loads were an AI agent rather
 * than a person — which meant "opened" systematically overstated human
 * reach. Stamping the request's own UA here makes that split visible without
 * a second client-side event. The classifier lives in
 * `src/lib/approveClientClass.ts`: since 2026-09-09 it tells Claude desktop's
 * in-app browser (a person; `client: 'claude_desktop'`) apart from agents —
 * the bare "claude" test had counted those people as agent-driven. */
async function clientClassification(): Promise<{ agent_driven: boolean; client: ApproveClient; user_agent: string }> {
  try {
    const ua = (await headers()).get("user-agent") ?? "";
    return { ...classifyApproveClient(ua), user_agent: ua.slice(0, 160) };
  } catch {
    return { agent_driven: false, client: "browser", user_agent: "" };
  }
}

/** `dashboardHref` is the page of the profile the link targets when known
 *  (profileDashboardHref), so "Back to dashboard" after an approval lands on
 *  the profile whose rules just changed rather than the default profile. */
function Card({ children, dashboardHref = "/dashboard" }: { children: React.ReactNode; dashboardHref?: string }) {
  return (
    <div className="mx-auto mt-16 max-w-lg px-6 pb-16">
      <div className="rounded-lg border border-border bg-card p-8">{children}</div>
      <p className="mt-4 text-center text-xs text-subtle">
        <Link href={dashboardHref} className="underline hover:text-foreground" data-testid="approve-back-to-dashboard">
          Back to dashboard
        </Link>
      </p>
    </div>
  );
}

/** Rebuild the link's own query string, so every redirect can return to the
 *  LIVE approve URL rather than a parameter-less dead end. */
function linkQuery(params: ApprovalSearchParams, src?: string): string {
  const q = new URLSearchParams();
  if (params.a) q.set(APPROVAL_PARAMS.action, params.a);
  if (params.k) q.set(APPROVAL_PARAMS.key, params.k);
  if (params.r) q.set(APPROVAL_PARAMS.target, params.r);
  if (params.s) q.set(APPROVAL_PARAMS.signature, params.s);
  // Keep the delivery marker through sign-out / try-again round trips, so
  // the open that finally converts is still attributed to the email.
  if (src === EMAIL_LINK_SOURCE_VALUE || src === BANNER_LINK_SOURCE_VALUE) q.set(EMAIL_LINK_SOURCE_PARAM, src);
  return q.toString();
}

export default async function ApprovePage({
  searchParams,
}: {
  searchParams: Promise<{
    a?: string; k?: string; r?: string; s?: string;
    result?: string; message?: string; sid?: string; did?: string; pid?: string; notice?: string;
    /** `email` when the link came from FGAC's own notification email (approvalNotify.ts). */
    src?: string;
    /** `1` on the way back from RestoreDrivePanel's Google pass. */
    drive_scope?: string;
    /** Slug of the profile an approval was written to (result=ok only). Not
     *  trusted: profileDashboardHref accepts only a well-formed slug, and the
     *  profile page itself resolves it within the signed-in user's profiles. */
    profile?: string;
  }>;
}) {
  const params = await searchParams;
  const link: ApprovalSearchParams = { a: params.a, k: params.k, r: params.r, s: params.s };

  if (params.result === "ok") {
    const dashboardHref = profileDashboardHref(params.profile);
    // Per-file (sheets/docs) approvals settle asynchronously on Google's
    // side — verify the grant is live before claiming the agent can retry
    // (grant-race fix).
    // The settle param is the kind's own setup id param (sid / did / pid).
    const settleKind = ACTIVE_DRIVE_FILE_KINDS.find(k => params[DRIVE_FILE_KINDS[k].setupIdParam]);
    if (settleKind) {
      return (
        <Card dashboardHref={dashboardHref}>
          <ApprovedSettling
            kind={settleKind}
            fileId={params[DRIVE_FILE_KINDS[settleKind].setupIdParam]!}
            message={params.message || "The permission has been granted."}
          />
        </Card>
      );
    }
    return (
      <Card dashboardHref={dashboardHref}>
        <h1 className="mb-2 text-xl font-bold text-success-foreground">✓ Approved</h1>
        <p className="text-sm text-muted-foreground">
          {params.message || "The permission has been granted."} The agent can
          retry its request now. You can review or remove this grant any time
          from your dashboard rules.
        </p>
      </Card>
    );
  }
  if (params.result === "error") {
    const q = linkQuery(link, params.src);
    return (
      <Card>
        <h1 className="mb-2 text-xl font-bold text-foreground">Approval failed</h1>
        <p className="text-sm text-muted-foreground">{params.message || "The link could not be processed."}</p>
        {q && (
          <Link
            href={`/dashboard/approve?${q}`}
            className="mt-4 inline-block rounded-sm bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground hover:opacity-90"
          >
            Try again with this link
          </Link>
        )}
      </Card>
    );
  }

  if (!link.a || !link.s) {
    return (
      <Card>
        <h1 className="mb-2 text-xl font-bold text-foreground">Missing link</h1>
        <p className="text-sm text-muted-foreground">This page needs an approval link to do anything.</p>
      </Card>
    );
  }

  const resolved = await resolveApprovalLink(link);

  // Link-funnel instrumentation. request_id is DETERMINISTIC, so repeated
  // opens of the same request join to one row — retries no longer look like
  // fresh unopened demand, which is what made this funnel read as 31% when
  // it converts near 58%.
  const { userId: clerkUserId } = await auth();
  const client = await clientClassification();
  // Wrong account: did this browser hold the OWNER's session just before the
  // current one (src/lib/secondAccount.ts)? If so the visitor is almost
  // certainly the owner's other identity — the 2026-09-17 case signed out of
  // the owner account on this very card and came back as a new account
  // eleven times — and the card leads with the repair instead of sign-out.
  let priorMatches = false;
  if (resolved.status === "wrong_account" && clerkUserId) {
    try {
      const jar = await cookies();
      priorMatches = priorSessionMatches(
        decodeLastAccount(jar.get(LAST_ACCOUNT_COOKIE)?.value),
        decodePrevAccount(jar.get(PREV_ACCOUNT_COOKIE)?.value),
        clerkUserId,
        resolved.details.ownerClerkUserId,
        Date.now(),
      );
    } catch { priorMatches = false; }
  }
  captureServerEvent(clerkUserId ?? "anonymous-approve", "approval_link_opened", {
    ...(resolved.status === "wrong_account" ? {
      delegate_offer: !resolved.details.delegationActive,
      delegation_active: resolved.details.delegationActive,
      prior_session_matches: priorMatches,
    } : {}),
    status: resolved.status,
    // Why an invalid open was invalid: `signature` is a bad link (expected,
    // agent-pasted); `unprovisioned` means a signed-in visitor could not get
    // a users row (a bug — monitoring §7.25 watches it).
    ...(resolved.status === "invalid" ? { invalid_reason: resolved.reason } : {}),
    // Who opened it. `visitor_row_provisioned: true` = this open is what gave
    // the account its FGAC row — a brand-new sign-up arriving THROUGH the
    // link (the wall sign-up class), which until 2026-09-30 resolved as
    // `invalid` and never saw the wrong-account card (monitoring §7.29d).
    visitor_row_provisioned: resolved.visitor?.rowProvisioned ?? null,
    visitor_account_age_s: resolved.visitor?.accountAgeS ?? null,
    // wrong_account carries the REAL request id (recomputed against the
    // resolved owner), so these opens join the funnel instead of vanishing
    // into request_id: undefined — recovery becomes measurable.
    request_id:
      resolved.status === "invalid" ? undefined
        : resolved.status === "wrong_account" ? resolved.details.requestId
          : resolved.payload.requestId,
    action:
      resolved.status === "invalid" ? peekApprovalParams(link).action
        : resolved.status === "wrong_account" ? resolved.details.action
          : resolved.payload.action,
    // Which channel delivered the URL: the notification email appends
    // `src=email`, the dashboard's pending-approvals banner `src=banner`
    // (neither is part of the signed params, so it changes nothing
    // about verification); anything else came through the agent's reply.
    link_source: params.src === EMAIL_LINK_SOURCE_VALUE ? "email"
      : params.src === BANNER_LINK_SOURCE_VALUE ? "banner" : "agent",
    ...client,
  });
  if (resolved.status === "fresh" || resolved.status === "already_granted") {
    // Not marked for wrong_account: the OWNER hasn't seen the link yet, and
    // "opened" gating any reminder logic must keep meaning the owner did.
    await markApprovalRequestOpened(resolved.payload.requestId);
  }

  if (resolved.status === "wrong_account") {
    const w = resolved.details;
    const returnTo = `/dashboard/approve?${linkQuery(link, params.src)}`;
    if (!w.delegationActive) {
      captureServerEvent(clerkUserId ?? "anonymous-approve", "delegation_prompt_shown", {
        surface: "approve_wall", prior_session_matches: priorMatches, action: w.action, request_id: w.requestId,
        visitor_row_provisioned: resolved.visitor?.rowProvisioned ?? null,
        account_age_s: resolved.visitor?.accountAgeS ?? null,
      });
    }
    // The visitor's mailbox is already attached to the owner: the repair is
    // done, only the switch remains. Otherwise offer it — first when the
    // markers say this browser was the owner moments ago, second (behind the
    // sign-out) when they do not: a link-holder can put this card in front
    // of anyone, and delegation is read access to a whole mailbox.
    const switchCopy = (
      <p className="text-sm text-muted-foreground">
        Approval links only work for the account they were issued for.
        Sign out and sign back in as <strong>{w.maskedOwnerEmail}</strong> —
        this link stays valid and will bring you right back here.
      </p>
    );
    // ONE component for both states, at ONE tree position whatever the
    // server knows: a client that just confirmed keeps its done view through
    // the re-render, and a return visit renders the same view server-side.
    const panel = (
      <DelegateToPanel
        targetMasked={w.maskedOwnerEmail}
        signedInEmail={w.signedInEmail}
        surface="approve_wall"
        target={{ kind: "approval", link, priorSessionMatches: priorMatches }}
        prominent={priorMatches}
        returnTo={returnTo}
        initialDone={w.delegationActive}
      />
    );
    return (
      <Card>
        <h1 className="mb-2 text-xl font-bold text-foreground">
          This link belongs to a different account
        </h1>
        <div className="mb-4 rounded-md border border-warning-foreground/30 bg-warning px-4 py-3 text-sm text-warning-foreground [overflow-wrap:anywhere]" data-testid="wrong-account-notice">
          This approval link was issued for <strong>{w.maskedOwnerEmail}</strong>{" "}
          (profile &ldquo;{w.keyLabel}&rdquo;), but you are signed in as{" "}
          <strong>{w.signedInEmail}</strong>.
        </div>
        {priorMatches ? (
          <>
            {panel}
            <div className="mt-5 border-t border-border pt-4">
              {switchCopy}
              <SignOutAndReturn returnTo={returnTo} secondary />
            </div>
          </>
        ) : (
          <>
            {switchCopy}
            <SignOutAndReturn returnTo={returnTo} />
            <div className="mt-5 border-t border-border pt-4">{panel}</div>
          </>
        )}
      </Card>
    );
  }

  if (resolved.status === "invalid") {
    // Reached only by a link that verifies against NOBODY: tampered, or
    // truncated in transit (2026-09-26: one owner opened an agent-pasted
    // docs_write link six times whose signature had lost its last
    // character). A signed-in visitor with no FGAC row no longer lands here —
    // resolveApprovalLink provisions the row and renders the card above.
    return (
      <Card>
        <h1 className="mb-2 text-xl font-bold text-foreground">Invalid link</h1>
        <p className="text-sm text-muted-foreground">
          This link is not valid for your account. If an agent gave it to you,
          check that you are signed in as the account the agent is connected
          to — approval links only work for their own owner. Otherwise ask the
          agent to request access again.
        </p>
      </Card>
    );
  }

  // Title stored at mint time (request_access `resourceName`) — the only name
  // source for a file Google does not share with FGAC yet: the URL never
  // carries one and Drive cannot resolve an unshared id. Without it the
  // pick-first panel shows a raw Google id while the Picker lists files by
  // title (the 2026-09 Picker-cancel leak).
  const storedName = resolved.payload.resourceName
    ? null
    : await getApprovalRequestResourceName(resolved.payload.requestId);
  const p: ApprovalPayload = storedName ? { ...resolved.payload, resourceName: storedName } : resolved.payload;

  const dashboardHref = profileDashboardHref(resolved.profileSlug);

  // Per-file approvals (sheets / docs / slides) share one picker-first flow.
  const fileKind = approvalFileKind(p.action);
  const fileId = approvalFileId(p);
  const isFile = !!(fileKind && fileId);
  const returnedFromRestore = params.drive_scope === "1";

  // The Google account whose Drive the Picker will list — the pick-first
  // panel names it. Two of this week's abandoned approvals (2026-09-09 review)
  // were people whose sheet lived in a DIFFERENT Google account than the one
  // connected to FGAC: the Picker could never show it, they cancelled within
  // seconds, and nothing on the page said which account it was searching.
  let connectedGoogleEmail: string | null = null;
  // Folder-based Drive access set up, but Google's token no longer carries it:
  // the page then offers to restore it instead of the Picker.
  let driveScopeLost = false;
  // …and this link's own profile uses it, so the agent is refused on every
  // file until it is back, even one Google still shares on its own.
  let restoreRequired = false;
  if (isFile) {
    try {
      const cu = await currentUser();
      connectedGoogleEmail = cu?.externalAccounts.find(
        acc => acc.provider === "oauth_google" || (acc.provider as string) === "google",
      )?.emailAddress ?? null;
      if (cu && await driveTreeFlagOn({ clerkUserId: cu.id, email: clerkPrimaryEmail(cu) })) {
        const profileUsesTree = await driveTreeConfigured(p.userId, p.proxyKeyId);
        if (profileUsesTree || await usesDriveTree(p.userId)) {
          const access = await checkGoogleAccess(cu);
          driveScopeLost = !access.driveFull && !access.disconnected;
          restoreRequired = driveScopeLost && profileUsesTree;
        }
      }
    } catch { /* copy degrades to "the connected Google account" */ }
  }

  if (resolved.status === "already_granted") {
    const approved = (
      <>
        <h1 className="mb-2 text-xl font-bold text-success-foreground">✓ Already approved</h1>
        <p className="text-sm text-muted-foreground">
          {describeApproval(p)} — this permission is already active, so there is
          nothing more to do here. The agent can retry its request now. You can
          review or remove the grant any time from your dashboard rules.
        </p>
      </>
    );
    return (
      <Card dashboardHref={dashboardHref}>
        {restoreRequired ? (
          <DriveAccessGate short={DRIVE_FILE_KINDS[fileKind!].shortNoun} returned={returnedFromRestore} alreadyApproved>{approved}</DriveAccessGate>
        ) : approved}
      </Card>
    );
  }

  async function approve(formData: FormData) {
    "use server";
    const rw = formData.get("permission") === "read_write";
    const submitted: ApprovalSearchParams = {
      a: (formData.get("a") as string) || undefined,
      k: (formData.get("k") as string) || undefined,
      r: (formData.get("r") as string) || undefined,
      s: (formData.get("s") as string) || undefined,
    };
    let picked: { id: string; name?: string }[] | undefined;
    const rawPicked = formData.get("picked");
    if (typeof rawPicked === "string" && rawPicked) {
      try {
        const parsed: unknown = JSON.parse(rawPicked);
        if (Array.isArray(parsed)) picked = parsed as { id: string; name?: string }[];
      } catch { /* malformed picked payload → treated as no pick info */ }
    }
    const q = linkQuery(submitted);
    const result = await approveMagicLink(submitted, rw, picked);
    if (result.ok) {
      if (result.needsFileGrant) {
        // Fallback only (verification was inconclusive at page load): the
        // rule exists but Google can't reach the file — finish in the kind's
        // recovery page.
        const d = DRIVE_FILE_KINDS[result.needsFileGrant.kind];
        const s = new URLSearchParams({ [d.setupIdParam]: result.needsFileGrant.fileId, from: "approval" });
        if (result.needsFileGrant.resourceName) s.set("name", result.needsFileGrant.resourceName);
        if (result.profileSlug) s.set("profile", result.profileSlug);
        redirect(`${d.setupPath}?${s.toString()}`);
      }
      const settle = result.grantedFile
        ? `&${DRIVE_FILE_KINDS[result.grantedFile.kind].setupIdParam}=${encodeURIComponent(result.grantedFile.fileId)}`
        : "";
      const profile = result.profileSlug ? `&profile=${encodeURIComponent(result.profileSlug)}` : "";
      redirect(`/dashboard/approve?result=ok&message=${encodeURIComponent(result.description)}${settle}${profile}`);
    }
    if (result.retryable) {
      // Nothing was written — return to the LIVE approve page (link intact)
      // with an inline notice, never to a parameter-less error card.
      redirect(`/dashboard/approve?${q}&notice=${encodeURIComponent(result.reason)}`);
    }
    // Even terminal-looking failures carry the link so the error card can
    // offer "Try again" — re-opening re-verifies and renders the true state.
    redirect(`/dashboard/approve?result=error&message=${encodeURIComponent(result.reason)}&${q}`);
  }

  const fileFlow = isFile ? (
    <FileApprovalFlow
      link={link}
      kind={fileKind!}
      fileId={fileId!}
      resourceName={p.resourceName || null}
      connectedGoogleEmail={connectedGoogleEmail}
      driveScopeLost={driveScopeLost}
      returnedFromRestore={returnedFromRestore}
      level={p.action.endsWith("_write") ? "write" : "expose"}
      approveAction={approve}
    />
  ) : null;

  return (
    <Card dashboardHref={dashboardHref}>
      <h1 className="mb-1 text-xl font-bold text-foreground">Approve agent permission?</h1>
      <p className="mb-5 text-sm text-muted-foreground">
        An AI agent connected to your account is asking for exactly this grant:
      </p>
      <div className="mb-5 rounded-md border border-warning-foreground/30 bg-warning px-4 py-3 text-sm font-medium text-warning-foreground [overflow-wrap:anywhere]">
        {describeApproval(p)}
      </div>
      {params.notice && (
        <div className="mb-5 rounded-md border border-border bg-card px-4 py-3 text-sm text-muted-foreground [overflow-wrap:anywhere]" data-testid="approve-notice">
          {params.notice}
        </div>
      )}
      {isFile ? (
        restoreRequired ? (
          <DriveAccessGate short={DRIVE_FILE_KINDS[fileKind!].shortNoun} returned={returnedFromRestore}>{fileFlow}</DriveAccessGate>
        ) : fileFlow
      ) : (
        <form action={approve} className="flex flex-col gap-4">
          <input type="hidden" name="a" value={link.a} />
          <input type="hidden" name="k" value={link.k ?? ""} />
          <input type="hidden" name="r" value={link.r ?? ""} />
          <input type="hidden" name="s" value={link.s} />
          <ApproveSubmitButton />
        </form>
      )}
      <p className="mt-4 text-xs text-subtle">
        This link grants only what is shown above, scoped to the requesting
        agent&apos;s profile. It stays valid until you approve — you can review
        or remove the grant any time from your dashboard rules.
      </p>
    </Card>
  );
}
