/**
 * Why an account action was refused, inside its dialog. It takes the focus: the pressed button is
 * disabled while the request runs, so the browser had dropped the focus out of the dialog. That
 * also announces it, and a second refusal is announced again.
 */
import { Banner } from "@cloudhal/ui";
import { WarningCircle } from "@phosphor-icons/react";
import { useEffect, useRef } from "react";

export function RefusalBanner({
  error,
  title,
  description,
}: {
  /** The refusal itself: a new one takes the focus again. */
  error: unknown;
  title: string;
  description: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (error) box.current?.focus();
  }, [error]);
  return (
    <div ref={box} role="alert" tabIndex={-1} className="outline-none">
      <Banner
        variant="error"
        size="sm"
        icon={<WarningCircle weight="fill" />}
        title={title}
        description={description}
      />
    </div>
  );
}
