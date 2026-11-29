export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type StockState = { [key: string]: Json };
export type Packet = { format: "kab-stock"; id: string; version: number; actor: string; state: StockState };
export type StockAction = { type: string; payload?: { [key: string]: Json } };
export type StoredRecord = { key: string; kind: string; position: number; payload: string; array: number };
export class StockError extends Error {
  constructor(message: string, public status = 400, public code = "INVALID") { super(message); }
}
