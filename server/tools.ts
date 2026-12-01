import { Type, type FunctionDeclaration } from "@google/genai";
import {
  createTicket,
  getBooking,
  getInventoryItem,
  searchBookingsByCustomer,
  searchInventory,
} from "./db.ts";
import type { ConversationContext } from "./context.ts";
import type { ToolCallRecord } from "./types.ts";

export const GROUNDING_TOOL_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: "get_booking",
    description:
      "Look up a customer service booking in SQLite by its booking ID (e.g., BK-1001). Always call this before stating any booking status, customer name, service, or slot time.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        booking_id: {
          type: Type.STRING,
          description: "The booking identifier, e.g. BK-1001",
        },
      },
      required: ["booking_id"],
    },
  },
  {
    name: "search_bookings",
    description:
      "Search customer bookings in SQLite by customer name or service keyword when the caller does not provide an exact booking ID.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: "Customer name or service keyword to search",
        },
      },
      required: ["query"],
    },
  },
  {
    name: "get_inventory_item",
    description:
      "Look up an inventory item in SQLite by SKU (e.g., SKU-101) to check exact available stock quantity.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        sku: {
          type: Type.STRING,
          description: "The inventory SKU code, e.g. SKU-101",
        },
      },
      required: ["sku"],
    },
  },
  {
    name: "search_inventory",
    description:
      "Search inventory items in SQLite by part name or keyword when the caller does not have the SKU.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: "Part name or keyword",
        },
      },
      required: ["query"],
    },
  },
  {
    name: "create_ticket",
    description:
      "Create a new persistent support ticket in SQLite for a caller issue or escalation follow-up. Returns the newly generated ticket ID.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        customer_name: {
          type: Type.STRING,
          description: "Name of the customer or caller",
        },
        issue: {
          type: Type.STRING,
          description: "Concise summary of the issue to log",
        },
      },
      required: ["customer_name", "issue"],
    },
  },
];

export function executeGroundingTool(
  name: string,
  args: Record<string, unknown>,
  ctx?: ConversationContext
): { result: unknown; record: ToolCallRecord } {
  let result: unknown;

  if (name === "get_booking") {
    const bookingId = String(args.booking_id ?? "");
    const booking = getBooking(bookingId);
    if (booking && ctx && !ctx.customerName) {
      ctx.customerName = booking.customer_name;
    }
    result = booking ?? { found: false, booking_id: bookingId };
  } else if (name === "search_bookings") {
    const query = String(args.query ?? "");
    const matches = searchBookingsByCustomer(query);
    if (matches.length === 1 && ctx && !ctx.customerName) {
      ctx.customerName = matches[0].customer_name;
    }
    result = { matches };
  } else if (name === "get_inventory_item") {
    const sku = String(args.sku ?? "");
    const item = getInventoryItem(sku);
    result = item ?? { found: false, sku };
  } else if (name === "search_inventory") {
    const query = String(args.query ?? "");
    const matches = searchInventory(query);
    result = { matches };
  } else if (name === "create_ticket") {
    const customerName = String(args.customer_name ?? ctx?.customerName ?? "Caller");
    const issue = String(args.issue ?? "Support follow-up");
    const ticket = createTicket(customerName, issue);
    if (ctx && !ctx.customerName && customerName !== "Caller") {
      ctx.customerName = customerName;
    }
    result = ticket;
  } else {
    result = { error: `Unknown tool: ${name}` };
  }

  return {
    result,
    record: {
      name,
      args,
      result,
      ts: Date.now(),
    },
  };
}
