import { useEffect, type RefObject } from "react";

/** Runs when the stage changes: a form whose top is scrolled out of view is brought back, so the new stage starts at its beginning. */
export function useStageTop(form: RefObject<HTMLElement | null>, stage: number) {
  useEffect(() => {
    if (form.current && form.current.getBoundingClientRect().top < 0)
      form.current.scrollIntoView({ block: "start" });
  }, [form, stage]);
}
