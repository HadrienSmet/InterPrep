import { ChangeEvent, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { InputStyleLess } from "@/components/ui";

type PreparationTitleInputProps = {
	readonly onChange: (title: string) => void;
	readonly title: string;
};
/**
 * The input is rendered in the app header, which only receives the new title once the preparation layout has
 * re-rendered and passed its node again: a controlled value coming from there lags behind fast typing and reverts
 * keystrokes. The input owns its value while focused and follows the title otherwise (load, dropped folder name).
 */
export const PreparationTitleInput = ({ onChange, title }: PreparationTitleInputProps) => {
	const [isFocused, setIsFocused] = useState(false);
	const [value, setValue] = useState(title);

	const { t } = useTranslation();

	useEffect(() => {
		if (!isFocused) setValue(title);
	}, [isFocused, title]);

	const handleBlur = () => setIsFocused(false);
	const handleChange = (e: ChangeEvent<HTMLInputElement>) => {
		setValue(e.target.value);
		onChange(e.target.value);
	};
	const handleFocus = () => setIsFocused(true);

	return (
		<InputStyleLess
			aria-label={t("preparations.titleLabel")}
			onBlur={handleBlur}
			onChange={handleChange}
			onFocus={handleFocus}
			placeholder={t("preparations.untitled")}
			value={value}
		/>
	);
};
