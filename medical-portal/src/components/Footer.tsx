import { useState } from "react";
import { Lock } from "lucide-react";
import { useI18n } from "../i18n/I18n";
import { Dialog } from "./ToolDialogs";

export function Footer({ remembered = false }: { remembered?: boolean }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <footer className="no-print mt-12 border-t border-slate-200 bg-white py-6 text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
      <div className="mx-auto flex max-w-6xl flex-col items-center gap-1 px-4 text-center">
        <p className="inline-flex items-center gap-1.5">
          <Lock className="h-3.5 w-3.5" aria-hidden />
          {remembered ? t.upload.privacyRemembered : t.footer.privacy}
        </p>
        <button type="button" onClick={() => setOpen(true)} className="font-medium text-teal-700 hover:underline dark:text-teal-300">
          {t.privacy.title}
        </button>
        <p className="text-slate-400 dark:text-slate-500">{t.footer.version}</p>
      </div>
      {open && (
        <Dialog title={t.privacy.title} onClose={() => setOpen(false)}>
          <dl className="space-y-3 text-sm">
            {t.privacy.points.map(([q, a]) => (
              <div key={q}>
                <dt className="font-medium">{q}</dt>
                <dd className="text-slate-600 dark:text-slate-300">{a}</dd>
              </div>
            ))}
          </dl>
        </Dialog>
      )}
    </footer>
  );
}
