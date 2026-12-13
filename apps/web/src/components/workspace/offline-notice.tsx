"use client";
// Connectivity is only known in the browser.
import { WifiOff } from "lucide-react";
import { useEffect, useState } from "react";
import { useI18n } from "../../i18n";

export function OfflineNotice({ onRetry }: { onRetry: () => void }) {
  const { t } = useI18n();
  const [isOffline, setIsOffline] = useState(false);

  useEffect(() => {
    const update = () => setIsOffline(!navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  if (!isOffline) return null;
  return (
    <div
      role="status"
      className="flex items-center gap-3 rounded-control bg-unmatched-bg p-3 text-unmatched-ink"
    >
      <WifiOff aria-hidden="true" className="size-5 shrink-0" strokeWidth={1.5} />
      <p className="flex-1">{t("treasurer.offlineNotice")}</p>
      <button type="button" onClick={onRetry} className="tap-target font-semibold underline">
        {t("treasurer.retry")}
      </button>
    </div>
  );
}
