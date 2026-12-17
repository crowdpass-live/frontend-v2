import type { Metadata } from "next";
import { AppShell, type ShellNavSection } from "@/components/app/AppShell";
import { AccountSlot } from "@/components/account/AccountMenu";
import { getCurrentUser, requireUser } from "@/lib/session";
import { GridIcon, HomeIcon, ScanIcon, TicketIcon, UserIcon } from "@/components/icons";

export const metadata: Metadata = {
  title: { default: "Games", template: "%s · CrowdPass Games" },
  robots: { index: false, follow: false },
};

/**
 * Chrome for games staff: cashiers, attendants, supervisors. Like the door,
 * staff are usually plain BUYER accounts an organizer assigned, so nothing
 * here is gated on a role — each screen's own API calls decide (403 → a
 * clear "not assigned" state).
 */
export default async function GamesStaffLayout({ children }: { children: React.ReactNode }) {
  await requireUser();
  const user = await getCurrentUser().catch(() => undefined);
  const sections: ShellNavSection[] = [
    { items: [{ href: "/games/staff", label: "Your games work", icon: <ScanIcon />, exact: true }] },
    {
      title: "More",
      items: [
        ...(user?.isOrganizer ? [{ href: "/host", label: "Host dashboard", icon: <GridIcon /> }] : []),
        { href: "/account/tickets", label: "My tickets", icon: <TicketIcon /> },
        { href: "/account", label: "Account", icon: <UserIcon />, exact: true },
        { href: "/", label: "Browse CrowdPass", icon: <HomeIcon />, exact: true },
      ],
    },
  ];
  return (
    <AppShell label="Games" home="/games/staff" sections={sections} account={<AccountSlot />}>
      {children}
    </AppShell>
  );
}
