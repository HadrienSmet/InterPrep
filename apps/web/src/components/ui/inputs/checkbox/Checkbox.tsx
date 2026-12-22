import { useEffect, useRef } from "react";

import { InputProps } from "../core";

import "./checkbox.scss";

type CheckboxProps =
    & Omit<InputProps, "type" | "ref">
    & {
        /** Partial selection (some children checked): only settable from JS on a native checkbox */
        readonly indeterminate?: boolean;
    };
export const Checkbox = ({ className, indeterminate = false, ...props }: CheckboxProps) => {
    const inputRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
        if (inputRef.current) inputRef.current.indeterminate = indeterminate;
    }, [indeterminate]);

    return (
        <input
            {...props}
            className={`checkbox ${className ?? ""}`}
            ref={inputRef}
            type="checkbox"
        />
    );
};
