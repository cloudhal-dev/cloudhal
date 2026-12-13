/**
 * Mounted once beside the router (RFC-0060 §8, #797): it answers `request`'s
 * `fresh_sign_in_required` hook, and only then loads the "Confirm it's you" dialog, which stays out
 * of Studio's first load (`bundle-budget.ts`). `request` asks once for every call refused meanwhile.
 */
import { lazy, Suspense, useEffect, useState } from "react";
import { onFreshSignInRequired } from "../lib/api/http.ts";

const StepUpDialog = lazy(() =>
  import("./StepUpDialog.tsx").then((m) => ({ default: m.StepUpDialog })),
);

type Answer = (confirmed: boolean) => void;

export function StepUpHost() {
  const [pending, setPending] = useState<Answer | undefined>(undefined);
  useEffect(() => {
    let current: Answer | undefined;
    const off = onFreshSignInRequired(
      () =>
        new Promise<boolean>((resolve) => {
          current = resolve;
          setPending(() => resolve);
        }),
    );
    return () => {
      off();
      current?.(false); // a refused call never waits on a dialog that is gone
    };
  }, []);
  if (!pending) return null;
  return (
    <Suspense fallback={null}>
      <StepUpDialog
        key={String(pending)}
        onAnswer={(confirmed) => {
          pending(confirmed);
          setPending(undefined);
        }}
      />
    </Suspense>
  );
}
