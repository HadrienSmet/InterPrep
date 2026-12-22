import { PropsWithChildren } from "react";

import "./formActions.scss";

type FormActionsProps =
    & PropsWithChildren
    & {
        readonly className?: string;
    };
/**
 * Buttons of a form, at its bottom right: put it last in the form (full width of the form, buttons aligned right),
 * the secondary action (cancel, close…) before the main one.
 */
export const FormActions = ({ children, className }: FormActionsProps) => (
    <div className={`form-actions ${className ?? ""}`}>
        {children}
    </div>
);
