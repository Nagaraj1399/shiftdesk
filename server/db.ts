import Database from "better-sqlite3";
import fs from "fs";
import path from "path";
import { SEED_BOOKINGS, SEED_INVENTORY, SEED_TICKETS } from "./seedData.ts";
import type { BookingRow, InventoryRow, TicketRow } from "./types.ts";

const DATA_DIR = path.resolve(process.cwd(), "data");
const DB_PATH = path.join(DATA_DIR, "shiftdesk.db");

let dbInstance: Database.Database | null = null;

export function getDb(): Database.Database {
  if (dbInstance) {
    return dbInstance;
  }

  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }

  const db = new Database(DB_PATH);
  db.pragma("journal_mode = WAL");

  db.exec(`
    CREATE TABLE IF NOT EXISTS bookings (
      id TEXT PRIMARY KEY,
      customer_name TEXT NOT NULL,
      service TEXT NOT NULL,
      status TEXT NOT NULL,
      slot_time TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS inventory (
      sku TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      qty_available INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tickets (
      id TEXT PRIMARY KEY,
      customer_name TEXT NOT NULL,
      issue TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);

  seedIfEmpty(db);
  dbInstance = db;
  return db;
}

function seedIfEmpty(db: Database.Database): void {
  const bookingCount = db.prepare("SELECT COUNT(*) as count FROM bookings").get() as { count: number };
  if (bookingCount.count === 0) {
    const insertBooking = db.prepare(
      "INSERT OR IGNORE INTO bookings (id, customer_name, service, status, slot_time) VALUES (?, ?, ?, ?, ?)"
    );
    const tx = db.transaction(() => {
      for (const row of SEED_BOOKINGS) {
        insertBooking.run(row.id, row.customer_name, row.service, row.status, row.slot_time);
      }
    });
    tx();
  }

  const inventoryCount = db.prepare("SELECT COUNT(*) as count FROM inventory").get() as { count: number };
  if (inventoryCount.count === 0) {
    const insertInventory = db.prepare(
      "INSERT OR IGNORE INTO inventory (sku, name, qty_available) VALUES (?, ?, ?)"
    );
    const tx = db.transaction(() => {
      for (const row of SEED_INVENTORY) {
        insertInventory.run(row.sku, row.name, row.qty_available);
      }
    });
    tx();
  }

  const ticketCount = db.prepare("SELECT COUNT(*) as count FROM tickets").get() as { count: number };
  if (ticketCount.count === 0) {
    const insertTicket = db.prepare(
      "INSERT OR IGNORE INTO tickets (id, customer_name, issue, status, created_at) VALUES (?, ?, ?, ?, ?)"
    );
    const tx = db.transaction(() => {
      for (const row of SEED_TICKETS) {
        insertTicket.run(row.id, row.customer_name, row.issue, row.status, row.created_at);
      }
    });
    tx();
  }
}

export function getBooking(bookingId: string): BookingRow | null {
  const normalized = bookingId.trim().toUpperCase();
  const db = getDb();
  const row = db
    .prepare("SELECT id, customer_name, service, status, slot_time FROM bookings WHERE UPPER(id) = ?")
    .get(normalized) as BookingRow | undefined;
  return row ?? null;
}

export function searchBookingsByCustomer(customerQuery: string): BookingRow[] {
  const q = `%${customerQuery.trim()}%`;
  const db = getDb();
  return db
    .prepare(
      "SELECT id, customer_name, service, status, slot_time FROM bookings WHERE customer_name LIKE ? OR service LIKE ? LIMIT 10"
    )
    .all(q, q) as BookingRow[];
}

export function getInventoryItem(sku: string): InventoryRow | null {
  const normalized = sku.trim().toUpperCase();
  const db = getDb();
  const row = db
    .prepare("SELECT sku, name, qty_available FROM inventory WHERE UPPER(sku) = ?")
    .get(normalized) as InventoryRow | undefined;
  return row ?? null;
}

export function searchInventory(query: string): InventoryRow[] {
  const q = `%${query.trim()}%`;
  const db = getDb();
  return db
    .prepare("SELECT sku, name, qty_available FROM inventory WHERE sku LIKE ? OR name LIKE ? LIMIT 10")
    .all(q, q) as InventoryRow[];
}

export function createTicket(customerName: string, issue: string): TicketRow {
  const db = getDb();
  const countRow = db.prepare("SELECT COUNT(*) as count FROM tickets").get() as { count: number };
  const nextNumber = 2001 + countRow.count;
  const id = `TK-${nextNumber}`;
  const createdAt = new Date().toISOString();
  const cleanName = customerName.trim() || "Unknown Caller";
  const cleanIssue = issue.trim() || "Frontline support follow-up";

  db.prepare(
    "INSERT INTO tickets (id, customer_name, issue, status, created_at) VALUES (?, ?, ?, ?, ?)"
  ).run(id, cleanName, cleanIssue, "open", createdAt);

  return {
    id,
    customer_name: cleanName,
    issue: cleanIssue,
    status: "open",
    created_at: createdAt,
  };
}

export function listAllGroundingData(): {
  bookings: BookingRow[];
  inventory: InventoryRow[];
  tickets: TicketRow[];
} {
  const db = getDb();
  const bookings = db
    .prepare("SELECT id, customer_name, service, status, slot_time FROM bookings ORDER BY id ASC")
    .all() as BookingRow[];
  const inventory = db
    .prepare("SELECT sku, name, qty_available FROM inventory ORDER BY sku ASC")
    .all() as InventoryRow[];
  const tickets = db
    .prepare("SELECT id, customer_name, issue, status, created_at FROM tickets ORDER BY created_at DESC")
    .all() as TicketRow[];

  return { bookings, inventory, tickets };
}
