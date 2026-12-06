/**
 * Errors of the forms layer. Each carries a stable `code` the API maps to a status:
 * `invalid_settings` / `invalid_input` 400, `not_found` 404, `conflict` 409 (CAS on `rev`),
 * `key_unavailable` 500 (a row sealed under a key this deployment no longer has). Messages never
 * contain a submitted value (RFC-0053 invariant 3).
 */
export type FormsErrorCode =
  | "invalid_settings"
  | "invalid_input"
  | "not_found"
  | "conflict"
  | "key_unavailable";

export class FormsError extends Error {
  override readonly name: string = "FormsError";
  readonly code: FormsErrorCode;

  constructor(code: FormsErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

/** A settings value outside its allowed set (400). */
export class FormSettingsError extends FormsError {
  override readonly name = "FormSettingsError";
  constructor(message: string) {
    super("invalid_settings", message);
  }
}

/** Input a person, agent or pipeline can fix (400). */
export class FormInputError extends FormsError {
  override readonly name = "FormInputError";
  constructor(message: string) {
    super("invalid_input", message);
  }
}

/** A write with a stale `rev` (409). */
export class FormConflictError extends FormsError {
  override readonly name = "FormConflictError";
  constructor(message = "forms changed somewhere else; reload and retry") {
    super("conflict", message);
  }
}

/** The submission does not exist on this site (404). */
export class FormNotFoundError extends FormsError {
  override readonly name = "FormNotFoundError";
  constructor(message = "not found") {
    super("not_found", message);
  }
}

/** A row sealed under a key version this deployment does not hold (500). */
export class FormKeyError extends FormsError {
  override readonly name = "FormKeyError";
  constructor(version: number) {
    super("key_unavailable", `no forms key for version ${version}`);
  }
}
