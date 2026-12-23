import { useState, type FormEvent } from "react";
import { KeyRound, Lock, Trash2 } from "lucide-react";
import type { DeviceMemory } from "../hooks/useDeviceMemory";
import { MIN_PASSPHRASE } from "../lib/vault";
import { useI18n } from "../i18n/I18n";

interface Props {
  memory: DeviceMemory;
  /** Open a file (the decrypted saved copy) exactly like an upload. */
  onOpen: (file: File) => void;
  busy: boolean;
}

const input =
  "w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-teal-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:focus:border-teal-400";
const primary =
  "inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-3 py-2 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-50 dark:bg-teal-600 dark:hover:bg-teal-500";
const secondary =
  "inline-flex items-center gap-1.5 rounded-md border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800";

/** Opt-in, passphrase-encrypted "remember my last file on this device". */
export function RememberPanel({ memory, onOpen, busy }: Props) {
  const { t } = useI18n();
  const [pass, setPass] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);

  const [label, setLabel] = useState("");
  const [adding, setAdding] = useState(false);
  const [chosen, setChosen] = useState<string | null>(null);

  if (!memory.available) return null;

  // The copy to unlock: the chosen one, else the first that isn't already open.
  const slot =
    memory.saved.find((s) => s.id === chosen) ?? memory.saved.find((s) => s.id !== memory.active?.id) ?? null;
  const nameOf = (s: { label: string }) => s.label || t.remember.unnamed;
  const showUnlock = slot !== null && !adding && slot.id !== memory.active?.id;
  const showSet = memory.remember && (adding || (!memory.hasSaved && !memory.unlocked));

  const reset = () => {
    setPass("");
    setConfirm("");
    setLabel("");
    setError(null);
  };

  const onSet = async (e: FormEvent) => {
    e.preventDefault();
    if (pass.length < MIN_PASSPHRASE) return setError(t.remember.tooShort(MIN_PASSPHRASE));
    if (pass !== confirm) return setError(t.remember.mismatch);
    setWorking(true);
    await memory.setPassphrase(pass, label);
    setWorking(false);
    setAdding(false);
    reset();
  };

  const onUnlock = async (e: FormEvent) => {
    e.preventDefault();
    if (!slot) return;
    setWorking(true);
    setError(null);
    const opened = await memory.unlock(slot.id, pass);
    setWorking(false);
    if (!opened) return setError(t.remember.wrong);
    reset();
    onOpen(new File([opened.bytes], opened.name));
  };

  const forgetButton = (s: { id: string; label: string }) => (
    <button
      type="button"
      onClick={() => {
        if (window.confirm(t.remember.confirmForget(s.label))) void memory.forget(s.id).then(reset);
      }}
      title={t.remember.forgetTitle}
      className={secondary}
    >
      <Trash2 className="h-3.5 w-3.5" aria-hidden />
      {t.remember.forget}
    </button>
  );

  return (
    <div className="mt-4 space-y-3">
      {showUnlock && (
        <form
          onSubmit={onUnlock}
          className="space-y-2 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
        >
          <p className="flex items-center gap-2 text-sm font-medium">
            <Lock className="h-4 w-4 text-teal-700 dark:text-teal-300" aria-hidden />
            {memory.saved.length === 1 && slot.label ? `${t.remember.lockedTitle}: ${slot.label}` : t.remember.lockedTitle}
          </p>
          {memory.saved.length > 1 && (
            <select aria-label={t.remember.choose} value={slot.id} onChange={(e) => { setChosen(e.target.value); setPass(""); setError(null); }} className={input}>
              {memory.saved.filter((s) => s.id !== memory.active?.id).map((s) => <option key={s.id} value={s.id}>{nameOf(s)}</option>)}
            </select>
          )}
          <input
            type="password"
            autoComplete="current-password"
            aria-label={t.remember.passphrase}
            placeholder={t.remember.passphrase}
            value={pass}
            onChange={(e) => setPass(e.target.value)}
            className={input}
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button type="submit" disabled={working || busy || pass === ""} className={primary}>
              <KeyRound className="h-4 w-4" aria-hidden />
              {working ? t.remember.unlocking : t.remember.unlock}
            </button>
            {forgetButton(slot)}
          </div>
        </form>
      )}

      <label className="flex cursor-pointer items-start gap-2.5 px-1 text-sm">
        <input
          type="checkbox"
          checked={memory.remember}
          onChange={(e) => {
            if (!e.target.checked && memory.hasSaved && !window.confirm(t.remember.confirmOff)) return;
            reset();
            setAdding(false);
            memory.setRemember(e.target.checked);
          }}
          className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-teal-700"
        />
        <span>
          <span className="font-medium">{t.remember.optIn}</span>
          <span className="block text-xs text-slate-500 dark:text-slate-400">{t.remember.help}</span>
        </span>
      </label>

      {showSet && (
        <form
          onSubmit={onSet}
          className="space-y-2 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
        >
          <p className="text-sm font-medium">{t.remember.setTitle}</p>
          <input
            maxLength={40}
            aria-label={t.remember.label}
            placeholder={t.remember.label}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            className={input}
          />
          <p className="text-xs text-slate-500 dark:text-slate-400">{t.remember.labelHint}</p>
          <input
            type="password"
            autoComplete="new-password"
            aria-label={t.remember.passphrase}
            placeholder={t.remember.passphrase}
            value={pass}
            onChange={(e) => setPass(e.target.value)}
            className={input}
          />
          <input
            type="password"
            autoComplete="new-password"
            aria-label={t.remember.confirm}
            placeholder={t.remember.confirm}
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            className={input}
          />
          <p className="text-xs text-slate-500 dark:text-slate-400">{t.remember.noRecovery}</p>
          <div className="flex gap-2">
            <button type="submit" disabled={working} className={primary}>
              {t.remember.setButton}
            </button>
            {adding && (
              <button type="button" onClick={() => { reset(); setAdding(false); }} className={secondary}>
                {t.editor.cancel}
              </button>
            )}
          </div>
        </form>
      )}

      {memory.remember && memory.active && (
        <p className="flex items-center justify-between gap-2 px-1 text-xs text-slate-500 dark:text-slate-400">
          <span className="flex items-center gap-1.5">
            <Lock className="h-3.5 w-3.5" aria-hidden />
            {memory.active.hasCopy ? t.remember.armedFor(memory.active.label) : t.remember.armed}
          </span>
          {memory.active.hasCopy && forgetButton(memory.active)}
        </p>
      )}

      {memory.remember && memory.hasSaved && !adding && (
        <button type="button" onClick={() => { reset(); setAdding(true); }} className="px-1 text-sm font-medium text-teal-700 hover:underline dark:text-teal-300">
          {t.remember.another}
        </button>
      )}

      {error && (
        <p role="alert" className="px-1 text-sm text-rose-700 dark:text-rose-300">
          {error}
        </p>
      )}
    </div>
  );
}
