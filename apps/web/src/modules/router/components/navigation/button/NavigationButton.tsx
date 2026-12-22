import { useMemo } from "react";
import { useLocation } from "react-router";
import { useTranslation } from "react-i18next";

import { Tooltip, useTooltip } from "@/components";
import { useLocale } from "@/hooks";
import { useLocaleNavigate } from "@/modules/router";

import { NAVIGATION, NavigationItem } from "../navigation.types";

type NavigationButtonProps =
    & NavigationItem
    & {
        readonly depth?: number;
        readonly displayNested: boolean;
    };

export const NavigationButton = ({
    depth = 0,
    icon,
    id,
    nestedNav,
    displayNested,
}: NavigationButtonProps) => {
	const { locale } = useLocale();
    const navigate = useLocaleNavigate();
    const location = useLocation();
	const { t } = useTranslation();
    const tooltip = useTooltip<HTMLButtonElement>();

    const navigation = location.pathname
        .split("/")
        .filter(Boolean)
		.filter(el => el !== locale);

    const buttonStyle = useMemo(() => ({
        fontSize: `${16 - (2 * depth)}px`,
        paddingLeft: `${12 + (depth * 16)}px`,
    }), [depth]);

    const isSelected = useMemo(() => navigation[depth] === id, [navigation, depth, id]);

    const handleClick = () => {
        const newPath = navigation.slice(0, depth);
        const updatedPath = [...newPath, id];

        let currentItem: NavigationItem | undefined;
        for (const key of updatedPath) {
            // @ts-expect-error
            currentItem = (currentItem?.nestedNav?.[key] ?? NAVIGATION[key.toUpperCase()]) as NavigationItem;
        }

        const descendFirst = (item: NavigationItem | undefined, path: string[]): string[] => {
            if (!item?.nestedNav) return path;

            const firstKey = Object.keys(item.nestedNav)[0];
            const nextItem = item.nestedNav[firstKey];

            return (descendFirst(nextItem, [...path, nextItem.id]));
        };

        const finalPath = descendFirst(currentItem, updatedPath);

        const urlPath = displayNested
            ? "/" + finalPath.join("/")
            : "/" + updatedPath[0];

        navigate(urlPath);
    };

    return (
        <div className="navigation-button">
            <button
                {...tooltip.handlers}
                aria-label={t(`navigation.buttons.${id}`)}
                className={isSelected ? "selected" : ""}
                data-navigation-selected={isSelected ? "true" : "false"}
                onClick={handleClick}
                ref={tooltip.anchorRef}
                style={buttonStyle}
                type="button"
            >
                {icon}
            </button>
            <Tooltip
                anchorRef={tooltip.anchorRef}
                content={t(`navigation.buttons.${id}`)}
                isOpen={tooltip.isOpen}
                placement="right"
            />

            {(displayNested && isSelected && nestedNav) && (
                <div className="nested-navigation">
                    {Object.values(nestedNav).map(item => (
                        <NavigationButton
                            {...item}
                            key={item.id}
                            depth={depth + 1}
                            displayNested
                        />
                    ))}
                </div>
            )}
        </div>
    );
};
