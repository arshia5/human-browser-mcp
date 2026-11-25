import type { Display, Pt } from '../core/coords.js';
export interface Permissions { accessibility: boolean; inputMonitoring: boolean; postEvent: boolean; eventTap: boolean; note?: string; [k: string]: unknown }
export type UserInputEvent = { kind: 'user_input' | 'emergency_stop'; via: string; detail?: unknown };
/** Platform-independent OS input provider. All authorized real input goes through an implementation of this interface. */
export interface InputProvider {
  readonly name: string; readonly simulated: boolean;
  start(): Promise<void>; stop(): Promise<void>;
  displays(): Promise<Display[]>; permissions(): Promise<Permissions>; cursor(): Promise<Pt>;
  moveTo(p: Pt): Promise<void>; mouseDown(button?: number, clicks?: number): Promise<void>; mouseUp(button?: number, clicks?: number): Promise<void>;
  scroll(dx: number, dy: number): Promise<void>; typeText(text: string, holdMs?: number): Promise<void>;
  key(key: string, modifiers?: string[], holdMs?: number): Promise<void>;
  activate?(pid: number): Promise<unknown>;
  releaseAll(): Promise<void>; arm(on: boolean): Promise<void>;
  onUserInput(cb: (e: UserInputEvent) => void): () => void;
}
