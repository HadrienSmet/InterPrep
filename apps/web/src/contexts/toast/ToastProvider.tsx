import { PropsWithChildren, useCallback, useEffect, useRef, useState } from "react";

import { Toasts } from "@/components/ui/toast";

import { ToastContext, ToastItem, ToastParams, ToastTypes } from "./ToastContext";

export const TOAST_DURATION = 6_000 as const;

export const ToastProvider = (props: PropsWithChildren) => {
    const [toasts, setToasts] = useState<Array<ToastItem>>([]);
    const nextIdRef = useRef(0);
    const timersRef = useRef(new Map<number, ReturnType<typeof setTimeout>>());

    const dismissToast = useCallback((id: number) => {
        clearTimeout(timersRef.current.get(id));
        timersRef.current.delete(id);
        setToasts(state => state.filter(toast => toast.id !== id));
    }, []);
    const showToast = useCallback(({ message, type = ToastTypes.error }: ToastParams) => {
        const id = nextIdRef.current++;

        setToasts(state => [...state, { id, message, type }]);
        timersRef.current.set(id, setTimeout(() => dismissToast(id), TOAST_DURATION));
    }, [dismissToast]);

    useEffect(() => {
        const timers = timersRef.current;

        return () => {
            timers.forEach(timer => clearTimeout(timer));
            timers.clear();
        };
    }, []);

    return (
        <ToastContext value={{ dismissToast, showToast, toasts }}>
            {props.children}
            <Toasts />
        </ToastContext>
    );
};
