interface LocalOwner {
  ownerKey: string;
  legacyInstanceId: string | null;
}

interface OwnerSource {
  resolve: (ownerKey?: string) => LocalOwner | null;
  subscribe: (listener: () => void) => () => void;
}

type Change = "owner" | "write" | "storage";
type Parser<T> = (value: unknown) => T;
type Options<T extends object> = {
  key: string;
  defaults: T;
  scope?: "account" | "global";
  parseLegacy?: Parser<T>;
} & (T[keyof T] extends string | number | boolean ? { parse?: Parser<T> } : { parse: Parser<T> }) &
  ({ format?: "json" } | { format: "text"; parse: Parser<T>; serialize: (value: T) => string });

let source: OwnerSource | undefined;
let unsubscribeOwner: (() => void) | undefined;
let currentOwnerKey: string | undefined;
const listeners = new Set<(reason: Change, key: string | null) => void>();

function notify(reason: Change, key: string | null) {
  const snapshot = [...listeners];
  for (const listener of snapshot) listener(reason, key);
}

function checkOwner() {
  const next = source?.resolve()?.ownerKey;
  if (next === currentOwnerKey) return;
  currentOwnerKey = next;
  notify("owner", null);
}

export function configureLocalStore(next: OwnerSource) {
  unsubscribeOwner?.();
  source = next;
  unsubscribeOwner = next.subscribe(checkOwner);
  checkOwner();
}

function onStorage(event: StorageEvent) {
  if (event.storageArea != null && event.storageArea !== window.localStorage) return;
  notify("storage", event.key);
}

function readFlat<T extends object>(defaults: T, input: unknown): T {
  const result = { ...defaults };
  if (input == null || typeof input !== "object") return result;
  for (const key of Object.keys(defaults) as (keyof T)[]) {
    if (!Object.hasOwn(input, key)) continue;
    const value = (input as T)[key];
    if (value === undefined || typeof value !== typeof defaults[key]) continue;
    if (typeof value === "number" && !Number.isFinite(value)) continue;
    result[key] = value;
  }
  return result;
}

function define<T extends object>(options: Options<T>) {
  // The account namespace is reserved even for dynamically named device panels.
  if (options.key.includes(":account:")) throw new Error("Expected an unscoped localStore key");
  const global = options.scope === "global";
  const defaults = () => structuredClone(options.defaults);

  function keys(ownerKey?: string) {
    if (global) return { primary: options.key, legacy: null };
    const owner = source?.resolve(ownerKey);
    if (!owner) return null;
    return {
      primary: `${options.key}:${owner.ownerKey}`,
      legacy:
        options.parseLegacy && owner.legacyInstanceId
          ? `${options.key}:${owner.legacyInstanceId}`
          : null,
    };
  }

  function read(target: ReturnType<typeof keys>): T | null {
    if (!target || typeof window === "undefined") return null;
    let raw: string | null;
    let parse = options.parse;
    try {
      raw = window.localStorage.getItem(target.primary);
      if (raw === null && target.legacy !== null) {
        raw = window.localStorage.getItem(target.legacy);
        parse = options.parseLegacy;
      }
    } catch {
      // A transient read failure must not turn a partial update into a replacement.
      return null;
    }
    if (raw === null) return defaults();
    try {
      const value: unknown = options.format === "text" ? raw : JSON.parse(raw);
      return parse ? parse(value) : readFlat(options.defaults, value);
    } catch {
      return defaults();
    }
  }

  function write(target: ReturnType<typeof keys>, value: T): boolean {
    if (!target || typeof window === "undefined") return false;
    try {
      const raw = options.format === "text" ? options.serialize(value) : JSON.stringify(value);
      window.localStorage.setItem(target.primary, raw);
    } catch {
      return false;
    }
    notify("write", target.primary);
    return true;
  }

  function subscribe(listener: (next: T, reason: Change) => void) {
    const callback = (reason: Change, key: string | null) => {
      if (reason === "owner" && global) return;
      const target = keys();
      if (reason !== "owner" && (!target || (key !== null && key !== target.primary))) return;
      listener(read(target) ?? defaults(), reason);
    };
    if (listeners.size === 0 && typeof window !== "undefined") {
      window.addEventListener("storage", onStorage);
    }
    listeners.add(callback);
    return () => {
      listeners.delete(callback);
      if (listeners.size === 0 && typeof window !== "undefined") {
        window.removeEventListener("storage", onStorage);
      }
    };
  }

  return {
    get: () => read(keys()) ?? defaults(),
    getForOwner: (ownerKey: string) => read(keys(ownerKey)) ?? defaults(),
    set: (value: T) => write(keys(), value),
    patch: (patch: Partial<T> | ((previous: T) => Partial<T>)) => {
      const target = keys();
      const previous = read(target);
      if (previous === null) return false;
      const update = typeof patch === "function" ? patch(previous) : patch;
      return write(target, { ...previous, ...update });
    },
    // Keep an explicit value so an earlier instance-scoped record cannot reappear.
    reset: () => write(keys(), defaults()),
    subscribe,
  };
}

export const localStore = {
  define,
  hasOwner: () => source?.resolve() != null,
};
