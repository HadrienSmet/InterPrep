import { FocusEvent, MouseEvent, useEffect, useRef, useState } from "react";

/** Hover delay before showing, so moving the mouse across a toolbar does not flash every tooltip */
const SHOW_DELAY = 400 as const;

export type TooltipTriggerHandlers<T extends HTMLElement> = {
    readonly onBlur: (e: FocusEvent<T>) => void;
    readonly onFocus: (e: FocusEvent<T>) => void;
    readonly onMouseDown: (e: MouseEvent<T>) => void;
};

/**
 * State and trigger handlers of a `Tooltip`: shown after a delay on hover and at once on keyboard focus,
 * hidden on leave, blur, click, Escape and scroll. `anchorRef` must be set on the trigger: hover is listened
 * on it directly (see below).
 */
export const useTooltip = <T extends HTMLElement>() => {
    const [isOpen, setIsOpen] = useState(false);

    const anchorRef = useRef<T>(null);
    /** A mouse click also focuses the anchor: only a keyboard focus must open the tooltip */
    const isPointerFocusRef = useRef(false);
    const timeoutRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

    const hide = () => {
        clearTimeout(timeoutRef.current);
        setIsOpen(false);
    };

    const handlers: TooltipTriggerHandlers<T> = {
        onBlur: () => {
            isPointerFocusRef.current = false;
            hide();
        },
        onFocus: () => {
            if (!isPointerFocusRef.current) setIsOpen(true);
            isPointerFocusRef.current = false;
        },
        onMouseDown: () => {
            isPointerFocusRef.current = true;
            hide();
        },
    };

    // Native listeners, not React props: React drops mouse events on disabled buttons, whose tooltip often
    // explains why they are disabled (the native `title` was shown on them too)
    useEffect(() => {
        const anchor = anchorRef.current;
        if (!anchor) return;

        const onMouseEnter = () => {
            clearTimeout(timeoutRef.current);
            timeoutRef.current = setTimeout(() => setIsOpen(true), SHOW_DELAY);
        };

        anchor.addEventListener("mouseenter", onMouseEnter);
        anchor.addEventListener("mouseleave", hide);

        return () => {
            anchor.removeEventListener("mouseenter", onMouseEnter);
            anchor.removeEventListener("mouseleave", hide);
        };
    }, []);

    useEffect(() => {
        if (!isOpen) return;

        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === "Escape") hide();
        };

        document.addEventListener("keydown", onKeyDown);
        // Capture: any scrollable parent moves the anchor away from the tooltip
        window.addEventListener("scroll", hide, true);

        return () => {
            document.removeEventListener("keydown", onKeyDown);
            window.removeEventListener("scroll", hide, true);
        };
    }, [isOpen]);
    useEffect(() => () => clearTimeout(timeoutRef.current), []);

    return ({ anchorRef, handlers, isOpen });
};
