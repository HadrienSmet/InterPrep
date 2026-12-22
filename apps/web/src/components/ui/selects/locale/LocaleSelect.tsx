import { useLocale } from "@/hooks";
import { SUPPORTED_LANGUAGES } from "@/i18n/languages";

import { Select } from "../core";

import "./localeSelect.scss";

export const LocaleSelect = () => {
    const { locale, setLocale } = useLocale();

    return (
        <Select
            className="locale-select"
            name="locale"
            onChange={setLocale}
            options={Object.keys(SUPPORTED_LANGUAGES).map(lang => ({
                value: lang,
                label: lang.toUpperCase(),
            }))}
            value={locale}
        />
    );
};
