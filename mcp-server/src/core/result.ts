import { randomUUID } from 'node:crypto';
export type ErrorCode = 'CANCELLED' | 'DEADLINE_EXCEEDED' | 'MAX_ACTIONS_EXCEEDED' | 'MAX_RETRIES_EXCEEDED' | 'NOT_AUTHORIZED' | 'DOMAIN_NOT_ALLOWED' | 'CONFIRMATION_REQUIRED'
  | 'STALE_ELEMENT' | 'ELEMENT_NOT_FOUND' | 'AMBIGUOUS_TARGET' | 'NOT_VISIBLE' | 'NOT_ACTIONABLE' | 'OCCLUDED' | 'COORDINATES_UNRELIABLE' | 'CALIBRATION_FAILED' | 'FOCUS_LOST' | 'FOCUS_MISMATCH'
  | 'BROWSER_DISCONNECTED' | 'DIALOG_BLOCKING' | 'PERMISSION_DENIED' | 'INPUT_ERROR' | 'VERIFY_FAILED' | 'INVALID_ARGUMENT' | 'LAYOUT_SHIFT' | 'MODEL_ERROR' | 'RESUME_REQUIRED' | 'BUSY' | 'INTERNAL';
export class AutomationError extends Error {
  constructor(readonly code: ErrorCode, message: string, public details?: Record<string, unknown>) { super(message); this.name = 'AutomationError'; }
}
export interface ToolResult<T = unknown> {
  status: 'ok' | 'failed' | 'cancelled' | 'partial';
  actionId: string; durationMs: number; state: string;
  verification?: { verified: boolean; checks: Record<string, unknown> };
  data?: T; warnings: string[]; error?: { code: ErrorCode; message: string; details?: Record<string, unknown> };
  untrustedContent?: boolean;
}
export const newActionId = () => `act_${randomUUID().slice(0, 12)}`;
export function fail(actionId: string, started: number, state: string, e: unknown, warnings: string[] = []): ToolResult {
  const err = e instanceof AutomationError ? e : new AutomationError('INTERNAL', e instanceof Error ? e.message : String(e));
  return { status: err.code === 'CANCELLED' ? 'cancelled' : 'failed', actionId, durationMs: Date.now() - started, state, warnings, error: { code: err.code, message: err.message, details: err.details } };
}
