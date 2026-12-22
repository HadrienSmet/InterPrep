import { ButtonHTMLAttributes, ReactNode } from "react";

import { Loader } from "../../loader";
import { Tooltip, TooltipPlacement, useTooltip } from "../../tooltip";

import "./iconButton.scss";

export type IconButtonSize = "xs" | "s" | "m" | "l";
/**
 * - ghost: transparent, light background on hover (toolbars, inline actions)
 * - floating: round surface with a shadow (floating tool panels, cards actions)
 */
export type IconButtonVariant = "ghost" | "floating";

type IconButtonProps =
    & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children" | "title">
    & {
        readonly children: ReactNode;
        readonly isPending?: boolean;
        /** Toggle buttons (selected tool…): rendered highlighted and exposed with `aria-pressed` */
        readonly isSelected?: boolean;
        readonly size?: IconButtonSize;
        /**
         * Required: an icon button has no visible text. Used as its accessible name (`aria-label`) and shown in a
         * custom tooltip on hover / keyboard focus (not as a native `title`)
         */
        readonly title: string;
        readonly tooltipPlacement?: TooltipPlacement;
        readonly variant?: IconButtonVariant;
    };
export const IconButton = ({
    children,
    className,
    disabled = false,
    isPending = false,
    isSelected,
    size = "m",
    title,
    tooltipPlacement = "top",
    type = "button",
    variant = "ghost",
    ...props
}: IconButtonProps) => {
    const tooltip = useTooltip<HTMLButtonElement>();

    const classNames = [
        "icon-button",
        `icon-button--${variant}`,
        `icon-button--${size}`,
        isSelected ? "icon-button--selected" : "",
        className ?? "",
    ].filter(Boolean).join(" ");

    return (
        <>
            <button
                {...props}
                aria-busy={isPending || undefined}
                aria-label={props["aria-label"] ?? title}
                aria-pressed={isSelected}
                className={classNames}
                disabled={disabled || isPending}
                onBlur={(e) => {
                    tooltip.handlers.onBlur(e);
                    props.onBlur?.(e);
                }}
                onFocus={(e) => {
                    tooltip.handlers.onFocus(e);
                    props.onFocus?.(e);
                }}
                onMouseDown={(e) => {
                    tooltip.handlers.onMouseDown(e);
                    props.onMouseDown?.(e);
                }}
                ref={tooltip.anchorRef}
                type={type}
            >
                {isPending
                    ? (<Loader size="small" />)
                    : children
                }
            </button>
            <Tooltip
                anchorRef={tooltip.anchorRef}
                content={title}
                isOpen={tooltip.isOpen}
                placement={tooltipPlacement}
            />
        </>
    );
};
