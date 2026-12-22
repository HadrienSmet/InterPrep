import { ReactNode, RefObject, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import "./tooltip.scss";

export type TooltipPlacement = "top" | "bottom" | "left" | "right";

const OPPOSITE_PLACEMENT: Record<TooltipPlacement, TooltipPlacement> = {
    bottom: "top",
    left: "right",
    right: "left",
    top: "bottom",
};
const OFFSET = 8 as const;
const VIEWPORT_MARGIN = 4 as const;

type TooltipPosition = {
    readonly left: number;
    readonly placement: TooltipPlacement;
    readonly top: number;
};

const getCoordinates = (anchor: DOMRect, tooltip: DOMRect, placement: TooltipPlacement) => {
    switch (placement) {
        case "bottom":
            return ({ left: anchor.left + (anchor.width - tooltip.width) / 2, top: anchor.bottom + OFFSET });
        case "left":
            return ({ left: anchor.left - tooltip.width - OFFSET, top: anchor.top + (anchor.height - tooltip.height) / 2 });
        case "right":
            return ({ left: anchor.right + OFFSET, top: anchor.top + (anchor.height - tooltip.height) / 2 });
        case "top":
        default:
            return ({ left: anchor.left + (anchor.width - tooltip.width) / 2, top: anchor.top - tooltip.height - OFFSET });
    }
};
const fitsInViewport = ({ left, top }: { left: number; top: number; }, tooltip: DOMRect) => (
    left >= VIEWPORT_MARGIN &&
    top >= VIEWPORT_MARGIN &&
    left + tooltip.width <= window.innerWidth - VIEWPORT_MARGIN &&
    top + tooltip.height <= window.innerHeight - VIEWPORT_MARGIN
);
const clamp = (value: number, max: number) => Math.min(Math.max(value, VIEWPORT_MARGIN), max - VIEWPORT_MARGIN);

/** Wanted placement, flipped to the opposite side when it overflows the viewport, then kept inside it */
const getPosition = (anchor: DOMRect, tooltip: DOMRect, placement: TooltipPlacement): TooltipPosition => {
    let finalPlacement = placement;
    let coordinates = getCoordinates(anchor, tooltip, placement);

    if (!fitsInViewport(coordinates, tooltip)) {
        const opposite = OPPOSITE_PLACEMENT[placement];
        const oppositeCoordinates = getCoordinates(anchor, tooltip, opposite);

        if (fitsInViewport(oppositeCoordinates, tooltip)) {
            finalPlacement = opposite;
            coordinates = oppositeCoordinates;
        }
    }

    return ({
        left: clamp(coordinates.left, window.innerWidth - tooltip.width),
        placement: finalPlacement,
        top: clamp(coordinates.top, window.innerHeight - tooltip.height),
    });
};

type TooltipProps = {
    readonly anchorRef: RefObject<HTMLElement | null>;
    readonly content: ReactNode;
    readonly isOpen: boolean;
    readonly placement?: TooltipPlacement;
};
/**
 * Custom replacement of the native `title` tooltip. Rendered in `#portals` with a fixed position, so no parent
 * `overflow: hidden` clips it. Purely visual: the anchor must carry its own accessible name (`aria-label`).
 * State and handlers come from `useTooltip`.
 */
export const Tooltip = ({ anchorRef, content, isOpen, placement = "top" }: TooltipProps) => {
    const [position, setPosition] = useState<TooltipPosition | null>(null);

    const tooltipRef = useRef<HTMLDivElement>(null);

    // Measured after a first hidden render: the tooltip size depends on its text
    useLayoutEffect(() => {
        if (!isOpen || !anchorRef.current || !tooltipRef.current) {
            setPosition(null);
            return;
        }

        setPosition(getPosition(
            anchorRef.current.getBoundingClientRect(),
            tooltipRef.current.getBoundingClientRect(),
            placement,
        ));
    }, [isOpen, content, placement]);

    if (!isOpen || !content) return (null);

    return (createPortal(
        <div
            aria-hidden
            className={`tooltip tooltip--${position?.placement ?? placement} ${position ? "tooltip--visible" : ""}`}
            ref={tooltipRef}
            style={{
                left: position?.left ?? 0,
                top: position?.top ?? 0,
            }}
        >
            {content}
        </div>,
        document.getElementById("portals") ?? document.body,
    ));
};
