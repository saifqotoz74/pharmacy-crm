'use strict';
module.exports = [
  `CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('admin','staff','viewer')), pw TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS customers (
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, phone TEXT NOT NULL,
    notes TEXT NOT NULL DEFAULT '', consent INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL, created_by INTEGER)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS customers_phone ON customers(phone)`,
  `CREATE TABLE IF NOT EXISTS plans (
    id INTEGER PRIMARY KEY AUTOINCREMENT, customer_id INTEGER NOT NULL REFERENCES customers(id),
    medicine TEXT NOT NULL, interval_days INTEGER NOT NULL CHECK (interval_days BETWEEN 1 AND 365),
    next_due TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','stopped')),
    stop_reason TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS plans_due ON plans(status, next_due)`,
  `CREATE TABLE IF NOT EXISTS contacts (
    id INTEGER PRIMARY KEY AUTOINCREMENT, customer_id INTEGER NOT NULL REFERENCES customers(id), plan_id INTEGER,
    channel TEXT NOT NULL CHECK (channel IN ('call','whatsapp','sms','visit')),
    outcome TEXT NOT NULL CHECK (outcome IN ('reminded','refilled','no_answer','postponed','stopped')),
    note TEXT NOT NULL DEFAULT '', user_id INTEGER, ts TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL, user_id INTEGER, action TEXT NOT NULL,
    entity TEXT NOT NULL, entity_id INTEGER, detail TEXT NOT NULL DEFAULT '')`,
  `CREATE TABLE IF NOT EXISTS login_attempts (
    username TEXT PRIMARY KEY, fails INTEGER NOT NULL DEFAULT 0, locked_until TEXT NOT NULL DEFAULT '')`
];
