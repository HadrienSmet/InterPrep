import { useState } from "react";
import { useTranslation } from "react-i18next";
import { PiEye, PiEyeSlash } from "react-icons/pi";

import { IconButton } from "../../buttons";
import { Input, InputProps } from "../core";

import "./secureInput.scss";

export const SecureInput = (props: InputProps) => {
    const [hidden, setHidden] = useState(true);

    const { t } = useTranslation();

    const toggleVisibility = () => setHidden(state => !state);

    return (
        <div className="secure-input">
            <Input
                {...props}
                type={hidden ? "password" : "text"}
            />
            <IconButton
                onClick={toggleVisibility}
                size="s"
                title={t(hidden ? "inputs.password.show" : "inputs.password.hide")}
            >
                {hidden
                    ? <PiEye />
                    : <PiEyeSlash />
                }
            </IconButton>
        </div>
    );
};
