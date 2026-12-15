import { useEffect } from "react";
import { Outlet, Navigate, useParams } from "react-router";

import i18n from "@/i18n";
import { DEFAULT_LOCALE, SUPPORTED_LOCALES } from "@/i18n/languages";

export const LocaleLayout = () => {
    const { locale } = useParams<{ locale: string }>();
    const isSupportedLocale = !!locale && (Object.values(SUPPORTED_LOCALES) as Array<string>).includes(locale);

    useEffect(() => {
        if (isSupportedLocale) {
            i18n.changeLanguage(locale);
        }
    }, [isSupportedLocale, locale]);

    if (!isSupportedLocale) {
        return (<Navigate to={`/${DEFAULT_LOCALE}`} replace />);
    }

    return (<Outlet />);
};
