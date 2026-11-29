import type { StockState, StoredRecord } from './types';
export function encodeState(state: StockState): Map<string, StoredRecord>;
export function decodeState(rows: StoredRecord[]): StockState;
export function stateDelta(previous: Map<string, StoredRecord>, next: Map<string, StoredRecord>): {
 upsert: StoredRecord[]; remove: string[]; inverse: { upsert: StoredRecord[]; remove: string[] };
};
