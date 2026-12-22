import { CSSProperties, useMemo } from "react";

import { capitalize, getNativeName, languages, normalizeCode } from "@/utils";

import { Select, SelectOption } from "../core";

type LanguageSelectProps = {
	readonly id?: string;
    readonly name: string;
    readonly onChange: (language: string) => void;
    readonly placeholder?: string;
	/** List of languages code to put in front of rest of languages */
	readonly recommandedItems?: Array<string>; 
    readonly style?: CSSProperties;
    readonly value?: string;
};
export const LanguageSelect = (props: LanguageSelectProps) => {
    const options: Array<SelectOption> = useMemo(() => {
        const output: Array<SelectOption> = [];

        for (const lng of languages) {
            const normalized = normalizeCode(lng.code);
            if (!normalized) {
                // Skip if don't succeed to normalize the code
                continue;
            }

            const autonym = getNativeName(normalized);
            if (!autonym) {
                // skip if runtime can not find the autonym
                continue;
            }

            output.push({
                value: normalized,
                label: capitalize(autonym),
            });
        }

		const sorted = output.sort((a, b) => a.label.localeCompare(b.label));
		const recommanded: Array<SelectOption> = [];

		if (props.recommandedItems) {
			for (const lng of props.recommandedItems) {
				const normalized = normalizeCode(lng);
				const lngInSortedIndex = sorted.findIndex(el => el.value === normalized);
				if (lngInSortedIndex === -1) {
					// Unknown language, or already moved to the recommended ones (duplicate)
					continue;
				}

				// Moved, not copied: a recommended language is not listed twice
				recommanded.push(...sorted.splice(lngInSortedIndex, 1));
			}
		}

		if (recommanded.length > 0 && sorted.length > 0) {
			recommanded[recommanded.length - 1] = {
				...recommanded[recommanded.length - 1],
				hasDividerAfter: true,
			};
		}

        return ([...recommanded, ...sorted]);
    }, []);

    return (
        <Select
            id={props.id}
            name={props.name}
            onChange={props.onChange}
            options={options}
            placeholder={props.placeholder}
            style={props.style}
            value={props.value}
        />
    );
};
