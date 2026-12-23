import { CSSProperties, MouseEventHandler, ReactNode } from "react";

import { Loader } from "../../loader";

import "./button.scss";

export type ButtonSize = "s" | "m";
/**
 * - primary: outlined, filled on hover (main action)
 * - filled: always filled (single main action of a screen, e.g. the auth forms)
 * - secondary: light outline (cancel, alternative action)
 * - ghost: no border (low emphasis action)
 */
export type ButtonVariant = "primary" | "filled" | "secondary" | "ghost";

type ButtonProps = {
    readonly children?: ReactNode;
    readonly className?: string;
    readonly disabled?: boolean;
    readonly id?: string;
    /** Toggle buttons (filters…): rendered filled and exposed with `aria-pressed` */
    readonly isSelected?: boolean;
    readonly isPending?: boolean;
    readonly label?: string;
    readonly onClick?: MouseEventHandler<HTMLButtonElement>;
    readonly size?: ButtonSize;
    readonly style?: CSSProperties;
    readonly title?: string;
    readonly type?: "button" | "submit" | "reset";
    readonly variant?: ButtonVariant;
};
export const Button = ({
    disabled = false,
    isPending = false,
    size = "m",
    type = "button",
    variant = "primary",
    ...props
}: ButtonProps) => {
    const classNames = [
        "button",
        `button--${variant}`,
        `button--${size}`,
        props.isSelected ? "button--selected" : "",
        isPending ? "button--pending" : "",
        props.className ?? "",
    ].filter(Boolean).join(" ");

    return (
        <button
            aria-busy={isPending || undefined}
            aria-pressed={props.isSelected}
            className={classNames}
            disabled={disabled || isPending}
            id={props.id}
            onClick={props.onClick}
            style={props.style}
            title={props.title}
            type={type}
        >
            {/* The content stays rendered while pending so the button keeps its size; the loader is laid over it */}
            <span className="button__content">{props.children ?? props.label}</span>
            {isPending && (
                <span className="button__loader">
                    <Loader size="small" theme="disabled" />
                </span>
            )}
        </button>
    );
};
