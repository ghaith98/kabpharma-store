import type { StockState, StockAction, Packet } from './types';
export function validate(state: unknown): StockState;
export function validateState(state: unknown): StockState;
export function freshData(): StockState;
export function applyAction(state: StockState, action: StockAction): StockState;
export function parsePacket(raw: string): Packet;
