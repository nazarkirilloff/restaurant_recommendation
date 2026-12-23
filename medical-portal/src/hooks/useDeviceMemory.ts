import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  forgetSaved,
  listSaved,
  loadSealed,
  newSlotId,
  rememberPreference,
  saveSealed,
  setRememberPreference,
  storageAvailable,
  type SavedSlot,
} from "../lib/deviceStore";
import { keyFor, newKey, seal, unseal, type OpenedFile, type VaultKey } from "../lib/vault";

interface Active extends SavedSlot {
  key: VaultKey;
}

export interface DeviceMemory {
  /** On-device storage works in this browser (otherwise the option is hidden). */
  available: boolean;
  /** The user opted in. */
  remember: boolean;
  /** Encrypted copies on this device, one per person. */
  saved: SavedSlot[];
  hasSaved: boolean;
  /** The copy that files opened and edits made now are saved to. */
  active: (SavedSlot & { hasCopy: boolean }) | null;
  /** A key is held in memory for this visit. */
  unlocked: boolean;
  setRemember: (on: boolean) => void;
  /** Start a new copy with its own passphrase. */
  setPassphrase: (passphrase: string, label: string) => Promise<void>;
  /** Decrypt a saved copy; null if the passphrase is wrong or the copy was altered. */
  unlock: (id: string, passphrase: string) => Promise<OpenedFile | null>;
  /** Save a successfully opened file, encrypted (no-op unless opted in and unlocked). */
  keep: (file: File) => Promise<void>;
  /** Stop saving to the active copy, leaving it as it is. */
  detach: () => void;
  forget: (id: string) => Promise<void>;
}

/**
 * State for the opt-in encrypted "remember my last file", one copy per person,
 * each with its own passphrase. Passphrases are never stored; only the derived,
 * non-extractable key of the copy in use is kept in memory for this visit.
 */
export function useDeviceMemory(): DeviceMemory {
  const [available, setAvailable] = useState(false);
  const [remember, setRememberState] = useState(rememberPreference);
  const [saved, setSaved] = useState<SavedSlot[]>([]);
  const [active, setActive] = useState<Active | null>(null);
  // Read by `keep`, which may run right after a state change.
  const activeRef = useRef<Active | null>(null);
  const activate = useCallback((a: Active | null) => {
    activeRef.current = a;
    setActive(a);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const ok = await storageAvailable();
      if (!ok) return;
      // listSaved also deletes any plaintext copy left by an earlier version.
      const s = await listSaved();
      if (cancelled) return;
      // Together: with the panel shown before the list is known, "choose a passphrase"
      // would flash up although a copy exists, and lose what was typed into it.
      setSaved(s);
      setAvailable(true);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const forget = useCallback(
    async (id: string) => {
      if (activeRef.current?.id === id) activate(null);
      await forgetSaved(id);
      setSaved(await listSaved());
    },
    [activate],
  );

  const setRemember = useCallback(
    (on: boolean) => {
      setRememberState(on);
      setRememberPreference(on);
      if (on) return;
      // "Off" means nothing stored and no key kept.
      activate(null);
      void (async () => {
        for (const s of await listSaved()) await forgetSaved(s.id);
        setSaved([]);
      })();
    },
    [activate],
  );

  const setPassphrase = useCallback(
    async (passphrase: string, label: string) => {
      const key = await newKey(passphrase);
      activate({ id: newSlotId(await listSaved()), label: label.trim().slice(0, 40), key });
    },
    [activate],
  );

  const unlock = useCallback(
    async (id: string, passphrase: string) => {
      const slots = await listSaved();
      setSaved(slots);
      const slot = slots.find((s) => s.id === id);
      const sealed = slot && (await loadSealed(id));
      if (!sealed) return null;
      const key = await keyFor(passphrase, sealed);
      const opened = await unseal(sealed, key);
      if (opened) activate({ ...slot, key });
      return opened;
    },
    [activate],
  );

  const keep = useCallback(
    async (file: File) => {
      const a = activeRef.current;
      if (!remember || !available || !a) return;
      const s = await seal({ name: file.name, savedAt: Date.now(), bytes: await file.arrayBuffer() }, a.key);
      // Forgotten or switched while encrypting: don't bring it back.
      if (activeRef.current !== a) return;
      if (await saveSealed(a.id, s, a.label)) setSaved(await listSaved());
    },
    [remember, available],
  );

  const detach = useCallback(() => activate(null), [activate]);

  return useMemo(
    () => ({
      available,
      remember: remember && available,
      saved,
      hasSaved: saved.length > 0,
      active: active && { id: active.id, label: active.label, hasCopy: saved.some((s) => s.id === active.id) },
      unlocked: active !== null,
      setRemember,
      setPassphrase,
      unlock,
      keep,
      detach,
      forget,
    }),
    [available, remember, saved, active, setRemember, setPassphrase, unlock, keep, detach, forget],
  );
}
