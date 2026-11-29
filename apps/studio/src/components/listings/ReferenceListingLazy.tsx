/**
 * RFC-0045 step 8a: the reference listing controls (`ReferenceListing.tsx`) load only when a
 * listing field is a reference, with the `fields` namespace their picker reads.
 */
import { lazy } from "react";
import { withMessages } from "../../i18n/index.tsx";

const load = () => withMessages(import("./ReferenceListing.tsx"), ["fields"]);

export const ReferenceFilter = lazy(() => load().then((m) => ({ default: m.ReferenceFilter })));
export const ReferenceCondition = lazy(() =>
  load().then((m) => ({ default: m.ReferenceCondition })),
);
