import { useCallback, useEffect, useRef, useState } from "react";
import { clearDraft, readDraft, sessionStorageSafe, writeDraft } from "@/lib/draft";

type UseDraftStateOptions<T> = {
  ttlMs?: number;
  /** Normaliza estados que não fazem sentido após um reload (ex.: "generating"). */
  revive?: (value: T) => T;
};

/**
 * Estado de formulário que sobrevive a erro de mutation, remount e reload da
 * mesma aba. O rascunho é gravado no sessionStorage com validade de 24h.
 */
export function useDraftState<T>(
  key: string,
  fallback: T,
  options: UseDraftStateOptions<T> = {},
) {
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const [value, setValue] = useState<T>(() =>
    readDraft(sessionStorageSafe(), key, fallback, optionsRef.current),
  );

  useEffect(() => {
    writeDraft(sessionStorageSafe(), key, value);
  }, [key, value]);

  const clear = useCallback(() => {
    clearDraft(sessionStorageSafe(), key);
  }, [key]);

  return [value, setValue, clear] as const;
}
