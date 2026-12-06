/**
 * Errors of the forms layer. Each carries a stable `code` the API maps to a status:
 * `invalid_settings` / `invalid_input` 400, `not_found` 404, `conflict` 409 (CAS on `rev`).
 * Messages never contain a submitted value or a secret (RFC-0057 invariant 1).
 */
export type FormsErrorCode = "invalid_settings" | "invalid_input" | "not_found" | "conflict";

export class FormsError extends Error {
  override readonly name: string = "FormsError";
  readonly code: FormsErrorCode;

  constructor(code: FormsErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

/** A settings value outside its allowed set, a destination included (400). */
export class FormSettingsError extends FormsError {
  override readonly name = "FormSettingsError";
  constructor(message: string) {
    super("invalid_settings", message);
  }
}

/** Input a person or the pipeline can fix (400). */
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

/** A destination or secret that does not exist on this site (404). */
export class FormNotFoundError extends FormsError {
  override readonly name = "FormNotFoundError";
  constructor(message = "not found") {
    super("not_found", message);
  }
}
