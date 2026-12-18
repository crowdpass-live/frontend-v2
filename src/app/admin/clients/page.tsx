import type { Metadata } from "next";
import { ClientSettings } from "@/components/admin/ClientSettings";

export const metadata: Metadata = { title: "Clients" };

export default function AdminClientsPage() {
  return <ClientSettings />;
}
