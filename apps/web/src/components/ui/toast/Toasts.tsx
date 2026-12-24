import { useTranslation } from "react-i18next";
import { PiX } from "react-icons/pi";

import { ToastTypes, useToast } from "@/contexts/toast/ToastContext";

import "./toasts.scss";

/** Floating alerts, top right of the screen, newest at the bottom. Rendered once by ToastProvider. */
export const Toasts = () => {
    const { dismissToast, toasts } = useToast();
    const { t } = useTranslation();

    if (toasts.length === 0) {
        return (null);
    }

    return (
        <div className="toasts">
            {toasts.map(toast => (
                <div
                    className={`toast toast--${toast.type}`}
                    key={toast.id}
                    role={toast.type === ToastTypes.error ? "alert" : "status"}
                >
                    <p className="toast__message">{toast.message}</p>
                    <button
                        aria-label={t("actions.close")}
                        className="toast__close"
                        onClick={() => dismissToast(toast.id)}
                        type="button"
                    >
                        <PiX />
                    </button>
                </div>
            ))}
        </div>
    );
};
