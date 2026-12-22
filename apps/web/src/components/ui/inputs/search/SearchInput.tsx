import { ChangeEvent, KeyboardEvent, useState } from "react";
import { PiMagnifyingGlass } from "react-icons/pi";
import { useTranslation } from "react-i18next";

import { Button } from "../../buttons";
import { Input } from "../core";

import "./searchInput.scss";

type SearchInputProps = {
    readonly onSubmit: (searchValue: string) => void;
    readonly placeholder: string;
};
export const SearchInput = ({
    onSubmit,
    placeholder,
}: SearchInputProps) => {
    const [searchValue, setSearchValue] = useState("");

    const { t } = useTranslation();

    const onChange = (e: ChangeEvent<HTMLInputElement>) => setSearchValue(e.target.value);
    const onClick = () => onSubmit(searchValue);
    const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
        if (e.key === "Enter") onSubmit(searchValue);
    };

    return (
        <div className="search-input-container">
            <div className="search-input">
                <PiMagnifyingGlass className="search-input__icon" />
                <Input
                    aria-label={placeholder}
                    onChange={onChange}
                    onKeyDown={onKeyDown}
                    placeholder={placeholder}
                    type="search"
                    value={searchValue}
                />
            </div>
            <Button onClick={onClick}>
                {t("actions.search")}
            </Button>
        </div>
    );
};
