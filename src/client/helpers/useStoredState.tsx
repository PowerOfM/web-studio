import {
  Dispatch,
  SetStateAction,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

const DEFAULT_DEBOUNCE_MS = 250;

export interface UseStoredStateOptions {
  min?: number;
  max?: number;
  debounceMs?: number;
}

export function useStoredState<T>(
  name: string,
  fallback: T,
  options?: UseStoredStateOptions,
): [T, Dispatch<SetStateAction<T>>] {
  const key = `ws_${name}`;
  const debounceMs = options?.debounceMs ?? DEFAULT_DEBOUNCE_MS;
  const fallbackType = typeof fallback;
  const isRawPrimitive =
    fallbackType === "number" ||
    fallbackType === "boolean" ||
    fallbackType === "string";

  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingSaveRef = useRef<(() => void) | null>(null);

  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      if (raw == null) {
        return fallback;
      }

      if (fallbackType === "number") {
        const value = Number(raw);
        if (
          Number.isFinite(value) &&
          (options?.min == null || value >= options.min) &&
          (options?.max == null || value <= options.max)
        ) {
          return value;
        }
        return fallback;
      } else if (fallbackType === "boolean") {
        return raw === "true";
      } else if (fallbackType === "string") {
        return raw;
      }

      return JSON.parse(raw);
    } catch (error) {
      console.warn(`Unable to read stored values for ${name}`, error);
      localStorage.removeItem(key);
    }
    return fallback;
  });

  const saveToStorage = useCallback(
    (newValue: T) => {
      try {
        if (newValue === undefined) {
          localStorage.removeItem(key);
        } else {
          const stringifiedValue = isRawPrimitive
            ? String(newValue)
            : JSON.stringify(newValue);

          localStorage.setItem(key, stringifiedValue);
        }
      } catch (error) {
        console.warn(`Unable to save stored values for ${name}`, error);
      }
    },
    [key, name, isRawPrimitive],
  );

  useEffect(() => {
    return () => {
      if (timeoutRef.current != null) {
        clearTimeout(timeoutRef.current);
        timeoutRef.current = null;
      }
      pendingSaveRef.current?.();
    };
  }, []);

  const setAndSaveValue = useCallback(
    (newValueOrFn: T | ((prev: T) => T)) => {
      setValue((prev) => {
        const newValue =
          typeof newValueOrFn === "function"
            ? (newValueOrFn as (prev: T) => T)(prev)
            : newValueOrFn;

        if (timeoutRef.current != null) {
          clearTimeout(timeoutRef.current);
          timeoutRef.current = null;
        }

        if (debounceMs <= 0) {
          pendingSaveRef.current = null;
          saveToStorage(newValue);
        } else {
          const flush = () => {
            timeoutRef.current = null;
            pendingSaveRef.current = null;
            saveToStorage(newValue);
          };
          pendingSaveRef.current = flush;
          timeoutRef.current = setTimeout(flush, debounceMs);
        }

        return newValue;
      });
    },
    [debounceMs, saveToStorage],
  );

  return [value, setAndSaveValue];
}
