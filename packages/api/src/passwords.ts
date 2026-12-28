/** The one rule for a new password: the invite, both reset links and "Set a new password". */
import type { StaffService } from "./auth.ts";
import { apiError } from "./errors.ts";

/** The password, or 400 `weak_password`. */
export function requirePassword(staff: StaffService, value: unknown): string {
  const { minPasswordLength: min, maxPasswordLength: max } = staff;
  if (typeof value !== "string" || value.length < min || value.length > max)
    throw apiError(400, "weak_password", `the password needs ${min} to ${max} characters`);
  return value;
}
