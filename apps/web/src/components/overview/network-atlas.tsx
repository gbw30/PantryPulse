"use client";

import { MotionConfig } from "motion/react";
import { AppShell, ShellProviders } from "@/components/shell/app-shell";
import { useNetwork } from "@/components/shell/network-switcher";
import { OverviewNetworkError, OverviewNoNetwork, OverviewSignedOut } from "./overview-states";
import { OverviewScreen } from "./overview-screen";

/** The Overview: a chosen network's sites, map and ranking (W5A-08), or what to do first when there is none (W5A-03). */
export function NetworkAtlas() {
  return <ShellProviders><AtlasForNetwork /></ShellProviders>;
}

function AtlasForNetwork() {
  const { state, network } = useNetwork();
  // One shell for every state: swapping shells when the network list settles would remount the
  // navigation and close a drawer or sign-in dialog opened meanwhile.
  return (
    <MotionConfig reducedMotion="user">
      <AppShell active="overview">
        {/* Keyed by network: another network starts from loading, with nothing selected. */}
        {network ? <OverviewScreen key={network.id} network={network} />
          : state.status === "loading" ? <p role="status" className="px-4 py-5 text-sm text-muted-foreground md:px-6">Loading networks…</p>
          : state.status === "signed_out" ? <OverviewSignedOut />
          : state.status === "error" ? <OverviewNetworkError code={state.code} />
          : <OverviewNoNetwork />}
      </AppShell>
    </MotionConfig>
  );
}
