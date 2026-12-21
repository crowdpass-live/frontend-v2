import { VendorNav } from "@/components/host/VendorNav";
import { fetchEventAnalytics, isWatchOnly, settle } from "@/lib/organizer";

/**
 * Vendors (#42–#44): applications to review, and the stalls and switch
 * behind them. Vendors apply from the public event page; there is no vendor
 * role — any signed-in account can apply.
 */
export default async function HostEventVendorsLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  // A co-organizer sees the applications only; stall setup is the organizer's.
  const analytics = await settle(fetchEventAnalytics(id));
  const watchOnly = analytics.ok && isWatchOnly(analytics.value);
  return (
    <div className="flex flex-col gap-5">
      {watchOnly ? null : <VendorNav eventId={id} />}
      {children}
    </div>
  );
}
