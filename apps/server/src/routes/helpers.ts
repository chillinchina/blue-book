import type { Response } from "express";
import { CrisisBlockedError } from "../services/ai";

/** Safety check-ins are returned as HTTP 200 with a marker so the client opens the care panel. */
export function isSafetyCheck(error: unknown): error is CrisisBlockedError {
  return error instanceof CrisisBlockedError;
}

export function sendSafetyCheck(res: Response, error: CrisisBlockedError): void {
  res.status(200).json(error.block);
}
