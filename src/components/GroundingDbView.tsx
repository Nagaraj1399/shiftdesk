import React, { useMemo, useState } from "react";
import { CheckCircle2, Clock, RefreshCw, Search, XCircle } from "lucide-react";
import type { GroundingData } from "../types";

interface GroundingDbViewProps {
  data: GroundingData | null;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
}

type TableTab = "bookings" | "inventory" | "tickets";

export const GroundingDbView: React.FC<GroundingDbViewProps> = ({
  data,
  loading,
  error,
  onRefresh,
}) => {
  const [activeTab, setActiveTab] = useState<TableTab>("bookings");
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");

  const filteredBookings = useMemo(() => {
    if (!data) return [];
    const q = query.trim().toLowerCase();
    return data.bookings.filter((b) => {
      const matchesQuery =
        !q ||
        b.id.toLowerCase().includes(q) ||
        b.customer_name.toLowerCase().includes(q) ||
        b.service.toLowerCase().includes(q);
      const matchesStatus = statusFilter === "all" || b.status === statusFilter;
      return matchesQuery && matchesStatus;
    });
  }, [data, query, statusFilter]);

  const filteredInventory = useMemo(() => {
    if (!data) return [];
    const q = query.trim().toLowerCase();
    return data.inventory.filter((item) => {
      const matchesQuery =
        !q || item.sku.toLowerCase().includes(q) || item.name.toLowerCase().includes(q);
      const matchesStatus =
        statusFilter === "all" ||
        (statusFilter === "out" && item.qty_available === 0) ||
        (statusFilter === "low" && item.qty_available > 0 && item.qty_available <= 5) ||
        (statusFilter === "in_stock" && item.qty_available > 5);
      return matchesQuery && matchesStatus;
    });
  }, [data, query, statusFilter]);

  const filteredTickets = useMemo(() => {
    if (!data) return [];
    const q = query.trim().toLowerCase();
    return data.tickets.filter((t) => {
      const matchesQuery =
        !q ||
        t.id.toLowerCase().includes(q) ||
        t.customer_name.toLowerCase().includes(q) ||
        t.issue.toLowerCase().includes(q);
      const matchesStatus = statusFilter === "all" || t.status === statusFilter;
      return matchesQuery && matchesStatus;
    });
  }, [data, query, statusFilter]);

  const handleTabChange = (tab: TableTab) => {
    setActiveTab(tab);
    setStatusFilter("all");
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="font-hud text-[10px] font-semibold" style={{ color: "var(--lime)" }}>
            Grounding Telemetry
          </div>
          <h1 className="text-xl font-semibold mt-1" style={{ color: "var(--text)" }}>
            SQLite Grounding Store
          </h1>
          <p className="text-sm mt-1" style={{ color: "var(--muted)" }}>
            Live bookings, warehouse inventory, and support tickets queried by FrontAgent and EscalationAgent tools.
          </p>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="holo-focus inline-flex items-center gap-2 px-4 py-2 rounded-full text-xs font-medium disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          style={{
            background: "rgba(12, 16, 36, 0.75)",
            border: "1px solid rgba(120, 200, 255, 0.28)",
            color: "var(--text)",
            boxShadow: "0 0 18px rgba(0, 229, 255, 0.12)",
          }}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} style={{ color: "var(--cyan)" }} />
          Refresh SQLite
        </button>
      </div>

      {error && (
        <div
          className="holo-glass px-4 py-3 text-sm"
          style={{
            borderColor: "rgba(255, 92, 122, 0.48)",
            color: "#FFE2E8",
          }}
        >
          {error}
        </div>
      )}

      {/* Segmented Tabs + Search + Filter */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div
          className="inline-flex items-center gap-1 p-1 rounded-full self-start"
          style={{
            background: "rgba(12, 16, 36, 0.72)",
            border: "1px solid rgba(120, 200, 255, 0.2)",
          }}
        >
          {(["bookings", "inventory", "tickets"] as TableTab[]).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => handleTabChange(tab)}
              className="holo-focus px-4 py-1.5 rounded-full text-xs font-medium transition-all whitespace-nowrap shrink-0 cursor-pointer"
              style={
                activeTab === tab
                  ? {
                      background: "rgba(var(--accent-rgb), 0.16)",
                      color: "var(--text)",
                      boxShadow: "inset 0 0 0 1px rgba(var(--accent-rgb), 0.4)",
                    }
                  : { color: "var(--muted)" }
              }
            >
              {tab === "bookings"
                ? `Bookings (${data?.bookings.length ?? 0})`
                : tab === "inventory"
                  ? `Inventory (${data?.inventory.length ?? 0})`
                  : `Tickets (${data?.tickets.length ?? 0})`}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <Search
              className="h-3.5 w-3.5 absolute left-3 top-1/2 -translate-y-1/2"
              style={{ color: "var(--muted)" }}
            />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search ID, customer, or part..."
              aria-label="Search SQLite records"
              className="holo-focus pl-8 pr-3.5 py-2 rounded-full text-xs"
              style={{
                background: "rgba(12, 16, 36, 0.72)",
                border: "1px solid rgba(120, 200, 255, 0.22)",
                color: "var(--text)",
              }}
            />
          </div>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter by status"
            className="holo-focus px-3.5 py-2 rounded-full text-xs cursor-pointer"
            style={{
              background: "rgba(12, 16, 36, 0.72)",
              border: "1px solid rgba(120, 200, 255, 0.22)",
              color: "var(--text)",
            }}
          >
            <option value="all">All statuses</option>
            {activeTab === "bookings" && (
              <>
                <option value="confirmed">Confirmed</option>
                <option value="pending">Pending</option>
                <option value="cancelled">Cancelled</option>
              </>
            )}
            {activeTab === "inventory" && (
              <>
                <option value="in_stock">In stock (&gt; 5)</option>
                <option value="low">Low stock (1–5)</option>
                <option value="out">Out of stock (0)</option>
              </>
            )}
            {activeTab === "tickets" && (
              <>
                <option value="open">Open</option>
                <option value="in_progress">In progress</option>
                <option value="resolved">Resolved</option>
              </>
            )}
          </select>
        </div>
      </div>

      {/* Holographic Data Table */}
      <div className="holo-glass holo-scanlines overflow-x-auto">
        {loading && !data ? (
          <div className="p-6 space-y-3">
            <div className="h-8 rounded-lg animate-pulse" style={{ background: "rgba(120, 200, 255, 0.1)" }} />
            <div className="h-8 rounded-lg animate-pulse" style={{ background: "rgba(120, 200, 255, 0.1)" }} />
            <div className="h-8 rounded-lg animate-pulse" style={{ background: "rgba(120, 200, 255, 0.1)" }} />
          </div>
        ) : activeTab === "bookings" ? (
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr
                className="border-b font-hud text-[10px]"
                style={{
                  borderColor: "rgba(120, 200, 255, 0.18)",
                  background: "rgba(5, 6, 15, 0.55)",
                  color: "var(--muted)",
                }}
              >
                <th className="py-3.5 px-4 font-semibold">Booking ID</th>
                <th className="py-3.5 px-4 font-semibold">Customer</th>
                <th className="py-3.5 px-4 font-semibold">Service</th>
                <th className="py-3.5 px-4 font-semibold">Status</th>
                <th className="py-3.5 px-4 font-semibold text-right">Slot Time</th>
              </tr>
            </thead>
            <tbody className="divide-y" style={{ borderColor: "rgba(120, 200, 255, 0.12)" }}>
              {filteredBookings.map((row) => {
                const statusStyle =
                  row.status === "confirmed"
                    ? { color: "var(--lime)", bg: "rgba(61, 255, 181, 0.12)" }
                    : row.status === "pending"
                      ? { color: "var(--amber)", bg: "rgba(255, 184, 77, 0.14)" }
                      : { color: "var(--coral)", bg: "rgba(255, 92, 122, 0.14)" };
                return (
                  <tr
                    key={row.id}
                    className="transition-colors hover:bg-white/[0.04]"
                    style={{ borderColor: "rgba(120, 200, 255, 0.12)" }}
                  >
                    <td className="py-3 px-4 font-mono text-xs font-medium" style={{ color: "var(--cyan)" }}>
                      {row.id}
                    </td>
                    <td className="py-3 px-4" style={{ color: "var(--text)" }}>
                      {row.customer_name}
                    </td>
                    <td className="py-3 px-4" style={{ color: "var(--muted)" }}>
                      {row.service}
                    </td>
                    <td className="py-3 px-4">
                      <span
                        className="inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-0.5 rounded-full"
                        style={{ background: statusStyle.bg, color: statusStyle.color }}
                      >
                        {row.status === "confirmed" ? (
                          <CheckCircle2 className="h-3 w-3" />
                        ) : row.status === "pending" ? (
                          <Clock className="h-3 w-3" />
                        ) : (
                          <XCircle className="h-3 w-3" />
                        )}
                        {row.status}
                      </span>
                    </td>
                    <td
                      className="py-3 px-4 font-mono text-xs text-right tabular-nums"
                      style={{ color: "var(--muted)" }}
                    >
                      {row.slot_time}
                    </td>
                  </tr>
                );
              })}
              {filteredBookings.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-sm" style={{ color: "var(--muted)" }}>
                    No matching bookings found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        ) : activeTab === "inventory" ? (
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr
                className="border-b font-hud text-[10px]"
                style={{
                  borderColor: "rgba(120, 200, 255, 0.18)",
                  background: "rgba(5, 6, 15, 0.55)",
                  color: "var(--muted)",
                }}
              >
                <th className="py-3.5 px-4 font-semibold">SKU</th>
                <th className="py-3.5 px-4 font-semibold">Part Description</th>
                <th className="py-3.5 px-4 font-semibold">Availability</th>
                <th className="py-3.5 px-4 font-semibold text-right">Qty Available</th>
              </tr>
            </thead>
            <tbody className="divide-y" style={{ borderColor: "rgba(120, 200, 255, 0.12)" }}>
              {filteredInventory.map((row) => {
                const avail =
                  row.qty_available === 0
                    ? { label: "Out of stock", color: "var(--coral)", bg: "rgba(255, 92, 122, 0.14)" }
                    : row.qty_available <= 5
                      ? { label: "Low stock", color: "var(--amber)", bg: "rgba(255, 184, 77, 0.14)" }
                      : { label: "In stock", color: "var(--lime)", bg: "rgba(61, 255, 181, 0.12)" };
                return (
                  <tr
                    key={row.sku}
                    className="transition-colors hover:bg-white/[0.04]"
                    style={{ borderColor: "rgba(120, 200, 255, 0.12)" }}
                  >
                    <td className="py-3 px-4 font-mono text-xs font-medium" style={{ color: "var(--cyan)" }}>
                      {row.sku}
                    </td>
                    <td className="py-3 px-4" style={{ color: "var(--text)" }}>
                      {row.name}
                    </td>
                    <td className="py-3 px-4 text-xs font-medium">
                      <span
                        className="inline-flex items-center px-2.5 py-0.5 rounded-full"
                        style={{ background: avail.bg, color: avail.color }}
                      >
                        {avail.label}
                      </span>
                    </td>
                    <td
                      className="py-3 px-4 font-mono text-xs text-right tabular-nums"
                      style={{ color: "var(--text)" }}
                    >
                      {row.qty_available}
                    </td>
                  </tr>
                );
              })}
              {filteredInventory.length === 0 && (
                <tr>
                  <td colSpan={4} className="py-8 text-center text-sm" style={{ color: "var(--muted)" }}>
                    No matching inventory items found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        ) : (
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr
                className="border-b font-hud text-[10px]"
                style={{
                  borderColor: "rgba(120, 200, 255, 0.18)",
                  background: "rgba(5, 6, 15, 0.55)",
                  color: "var(--muted)",
                }}
              >
                <th className="py-3.5 px-4 font-semibold">Ticket ID</th>
                <th className="py-3.5 px-4 font-semibold">Customer</th>
                <th className="py-3.5 px-4 font-semibold">Issue Summary</th>
                <th className="py-3.5 px-4 font-semibold">Status</th>
                <th className="py-3.5 px-4 font-semibold text-right">Created</th>
              </tr>
            </thead>
            <tbody className="divide-y" style={{ borderColor: "rgba(120, 200, 255, 0.12)" }}>
              {filteredTickets.map((row) => {
                const st =
                  row.status === "resolved"
                    ? { color: "var(--lime)", bg: "rgba(61, 255, 181, 0.12)" }
                    : row.status === "in_progress"
                      ? { color: "var(--amber)", bg: "rgba(255, 184, 77, 0.14)" }
                      : { color: "var(--coral)", bg: "rgba(255, 92, 122, 0.16)" };
                return (
                  <tr
                    key={row.id}
                    className="transition-colors hover:bg-white/[0.04]"
                    style={{ borderColor: "rgba(120, 200, 255, 0.12)" }}
                  >
                    <td className="py-3 px-4 font-mono text-xs font-medium" style={{ color: "var(--coral)" }}>
                      {row.id}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap" style={{ color: "var(--text)" }}>
                      {row.customer_name}
                    </td>
                    <td className="py-3 px-4" style={{ color: "var(--muted)" }}>
                      {row.issue}
                    </td>
                    <td className="py-3 px-4 text-xs font-medium whitespace-nowrap">
                      <span
                        className="inline-flex items-center px-2.5 py-0.5 rounded-full"
                        style={{ background: st.bg, color: st.color }}
                      >
                        {row.status}
                      </span>
                    </td>
                    <td
                      className="py-3 px-4 font-mono text-xs text-right tabular-nums whitespace-nowrap"
                      style={{ color: "var(--muted)" }}
                    >
                      {row.created_at.slice(0, 16).replace("T", " ")}
                    </td>
                  </tr>
                );
              })}
              {filteredTickets.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-sm" style={{ color: "var(--muted)" }}>
                    No matching support tickets found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};
