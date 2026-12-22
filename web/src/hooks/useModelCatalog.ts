// The served model catalog, for every picker. A daily job writes the file next
// to the page; this hook reads it and keeps the last good copy, so a missing,
// old or broken file never empties a picker.
//
// The page server answers any unknown path with index.html and status 200, so
// a 200 says nothing: the body must be a catalog. Only a good body is stored.

import { useEffect, useState } from "react";

// oxlint-disable-next-line eslint/no-restricted-imports -- A static file next to the page, not a host- or session-scoped API call, so it needs no auth or routing header.
import { hostFetch } from "@/lib/host";
import { parseModelCatalog, type ModelCatalog } from "@/lib/modelCatalog";

const CATALOG_PATH = "/models-catalog.json";
const STORAGE_KEY = "omnigent.modelCatalog.v1";

function readStored(): ModelCatalog | null {
  if (typeof window === "undefined") return null;
  try {
    return parseModelCatalog(JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "null"));
  } catch {
    // Unreadable storage or a corrupt copy: nothing is stored.
    return null;
  }
}

function writeStored(catalog: ModelCatalog): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(catalog));
  } catch {
    // Quota exceeded or storage disabled: the picker keeps working, only the
    // stored fallback stops updating.
  }
}

async function fetchCatalog(): Promise<ModelCatalog | null> {
  try {
    const res = await hostFetch(CATALOG_PATH, { cache: "no-store" });
    return parseModelCatalog(await res.json());
  } catch {
    // Offline, or a body that is not JSON (the page server's index.html answer).
    return null;
  }
}

/** The served model catalog, or the last good copy when the served one cannot be read. */
export function useModelCatalog(): { catalog: ModelCatalog | null; isLoading: boolean } {
  const [catalog, setCatalog] = useState<ModelCatalog | null>(readStored);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    void fetchCatalog().then((served) => {
      if (served) writeStored(served);
      if (cancelled) return;
      if (served) setCatalog(served);
      setIsLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return { catalog, isLoading };
}
