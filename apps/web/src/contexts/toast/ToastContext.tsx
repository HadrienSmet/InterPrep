import { createContext, useContext } from "react";

import { getContextError } from "../utils";

export const ToastTypes = {
    error: "error",
    success: "success",
} as const;
export type ToastType = typeof ToastTypes[keyof typeof ToastTypes];

export type ToastParams = {
    /** Already translated text */
    readonly message: string;
    readonly type?: ToastType;
};
export type ToastItem =
    & Required<ToastParams>
    & { readonly id: number };

export type ToastContextValue = {
    readonly dismissToast: (id: number) => void;
    readonly showToast: (params: ToastParams) => void;
    readonly toasts: Array<ToastItem>;
};

export const ToastContext = createContext<ToastContextValue | null>(null);

export const useToast = () => {
    const context = useContext(ToastContext);

    if (!context) {
        throw new Error(getContextError("useToast", "ToastProvider"));
    }

    return (context);
};
