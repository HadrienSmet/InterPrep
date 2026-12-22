import {
    ChangeEvent,
    CSSProperties,
    KeyboardEvent,
    useEffect,
    useId,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
} from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { PiCaretDown, PiCheck, PiMagnifyingGlass } from "react-icons/pi";

import "./select.scss";

export type SelectOption = {
    /** Draws a separator under the option (e.g. after the recommended languages); hidden while searching */
    readonly hasDividerAfter?: boolean;
    readonly value: string;
    readonly label: string;
};
export type SelectVariant = "default" | "ghost";

/** Above this number of options the dropdown gets a search field (e.g. the ~180 languages) */
const SEARCH_THRESHOLD = 10 as const;
const DROPDOWN_MAX_HEIGHT = 320 as const;
const DROPDOWN_MIN_SPACE = 200 as const;
const DROPDOWN_OFFSET = 4 as const;
const VIEWPORT_MARGIN = 8 as const;
const TYPEAHEAD_RESET_DELAY = 500 as const;

type DropdownPosition = {
    readonly bottom?: number;
    readonly left: number;
    readonly maxHeight: number;
    readonly top?: number;
    readonly width: number;
};

/** Case and accent insensitive, so "fra" finds "Français" */
const normalizeSearch = (text: string) => (
    text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
);

/**
 * The dropdown is rendered in a portal with a fixed position: the select is used inside modals, accordions and
 * scrollable panels whose `overflow: hidden` would clip it.
 */
const getDropdownPosition = (trigger: HTMLElement): DropdownPosition => {
    const rect = trigger.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom - DROPDOWN_OFFSET - VIEWPORT_MARGIN;
    const spaceAbove = rect.top - DROPDOWN_OFFSET - VIEWPORT_MARGIN;
    const opensAbove = spaceBelow < DROPDOWN_MIN_SPACE && spaceAbove > spaceBelow;

    if (opensAbove) {
        return ({
            bottom: window.innerHeight - rect.top + DROPDOWN_OFFSET,
            left: rect.left,
            maxHeight: Math.min(DROPDOWN_MAX_HEIGHT, spaceAbove),
            width: rect.width,
        });
    }

    return ({
        left: rect.left,
        maxHeight: Math.min(DROPDOWN_MAX_HEIGHT, spaceBelow),
        top: rect.bottom + DROPDOWN_OFFSET,
        width: rect.width,
    });
};

type SelectProps = {
    readonly "aria-label"?: string;
    readonly className?: string;
    /** Initial value when uncontrolled */
    readonly defaultValue?: string;
    readonly disabled?: boolean;
    /** Put on the trigger, so a `<label htmlFor>` names it */
    readonly id?: string;
    readonly name: string;
    readonly options: Array<SelectOption>;
    /** Shown while no option is selected. Without it, the first option is shown, like a native select */
    readonly placeholder?: string;
    /** Defaults to true above SEARCH_THRESHOLD options */
    readonly searchable?: boolean;
    readonly style?: CSSProperties;
    /** Controlled value: the select only shows it and reports picks through `onChange` */
    readonly value?: string;
    readonly variant?: SelectVariant;

    readonly onChange: (value: string) => void;
};
export const Select = ({
    defaultValue,
    disabled = false,
    options,
    placeholder,
    variant = "default",
    ...props
}: SelectProps) => {
    const [activeIndex, setActiveIndex] = useState(-1);
    const [internalValue, setInternalValue] = useState(defaultValue);
    const [isOpen, setIsOpen] = useState(false);
    const [position, setPosition] = useState<DropdownPosition | null>(null);
    const [searchValue, setSearchValue] = useState("");

    const dropdownRef = useRef<HTMLDivElement>(null);
    const listRef = useRef<HTMLUListElement>(null);
    const searchRef = useRef<HTMLInputElement>(null);
    const triggerRef = useRef<HTMLButtonElement>(null);
    const typeaheadRef = useRef({ buffer: "", timeoutId: undefined as ReturnType<typeof setTimeout> | undefined });

    const { t } = useTranslation();
    const generatedId = useId();
    const triggerId = props.id ?? `select-${generatedId}`;
    const listboxId = `${triggerId}-listbox`;

    const isSearchable = props.searchable ?? options.length > SEARCH_THRESHOLD;
    const selectedValue = props.value ?? internalValue;
    const selectedOption = (
        options.find(option => option.value === selectedValue) ??
        (placeholder === undefined ? options[0] : undefined)
    );

    const filteredOptions = useMemo(() => {
        const normalizedSearch = normalizeSearch(searchValue.trim());
        if (!isSearchable || normalizedSearch === "") return (options);

        return (options.filter(option => normalizeSearch(option.label).includes(normalizedSearch)));
    }, [isSearchable, options, searchValue]);

    const getOptionId = (index: number) => `${listboxId}-option-${index}`;

    const open = () => {
        if (disabled) return;

        const selectedIndex = options.findIndex(option => option.value === selectedOption?.value);

        setSearchValue("");
        setActiveIndex(Math.max(selectedIndex, 0));
        setIsOpen(true);
    };
    const close = (shouldFocusTrigger = true) => {
        setIsOpen(false);
        if (shouldFocusTrigger) triggerRef.current?.focus();
    };
    const pick = (option: SelectOption) => {
        if (option.value !== selectedValue) {
            if (props.value === undefined) setInternalValue(option.value);
            props.onChange(option.value);
        }
        close();
    };
    const moveActiveIndex = (nextIndex: number) => {
        if (filteredOptions.length === 0) return;

        setActiveIndex(Math.min(Math.max(nextIndex, 0), filteredOptions.length - 1));
    };
    const typeahead = (character: string) => {
        const typeaheadState = typeaheadRef.current;
        clearTimeout(typeaheadState.timeoutId);
        typeaheadState.buffer += normalizeSearch(character);
        typeaheadState.timeoutId = setTimeout(() => { typeaheadState.buffer = ""; }, TYPEAHEAD_RESET_DELAY);

        const matchIndex = filteredOptions.findIndex(option => normalizeSearch(option.label).startsWith(typeaheadState.buffer));
        if (matchIndex !== -1) setActiveIndex(matchIndex);
    };

    /** Keys shared by the trigger and the search field while the dropdown is open */
    const onOpenKeyDown = (e: KeyboardEvent<HTMLElement>) => {
        switch (e.key) {
            case "ArrowDown":
                e.preventDefault();
                moveActiveIndex(activeIndex + 1);
                break;
            case "ArrowUp":
                e.preventDefault();
                moveActiveIndex(activeIndex - 1);
                break;
            case "Home":
                e.preventDefault();
                moveActiveIndex(0);
                break;
            case "End":
                e.preventDefault();
                moveActiveIndex(filteredOptions.length - 1);
                break;
            case "Enter": {
                e.preventDefault();
                const activeOption = filteredOptions[activeIndex];
                if (activeOption) pick(activeOption);
                break;
            }
            case "Escape":
                // Closes only the dropdown, not the modal it may be in
                e.preventDefault();
                e.stopPropagation();
                close();
                break;
            case "Tab":
                close(false);
                break;
            default:
                return (false);
        }

        return (true);
    };
    const onTriggerKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
        if (!isOpen) {
            if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) {
                e.preventDefault();
                open();
            }
            return;
        }

        if (onOpenKeyDown(e)) return;

        if (e.key === " ") {
            e.preventDefault();
            const activeOption = filteredOptions[activeIndex];
            if (activeOption) pick(activeOption);
            return;
        }
        if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
            typeahead(e.key);
        }
    };
    const onSearchChange = (e: ChangeEvent<HTMLInputElement>) => {
        setSearchValue(e.target.value);
        setActiveIndex(0);
    };

    useLayoutEffect(() => {
        if (!isOpen || !triggerRef.current) return;

        const trigger = triggerRef.current;
        const updatePosition = () => setPosition(getDropdownPosition(trigger));

        updatePosition();
        // Capture: also follows the scroll of any scrollable parent
        window.addEventListener("scroll", updatePosition, true);
        window.addEventListener("resize", updatePosition);

        return () => {
            window.removeEventListener("scroll", updatePosition, true);
            window.removeEventListener("resize", updatePosition);
        };
    }, [isOpen]);
    useEffect(() => {
        if (!isOpen) return;

        const handleOutsideMouseDown = (event: MouseEvent) => {
            const target = event.target as Node;
            if (triggerRef.current?.contains(target) || dropdownRef.current?.contains(target)) return;

            close(false);
        };

        document.addEventListener("mousedown", handleOutsideMouseDown);

        return () => document.removeEventListener("mousedown", handleOutsideMouseDown);
    }, [isOpen]);
    useEffect(() => {
        if (isOpen && isSearchable) searchRef.current?.focus();
    }, [isOpen, isSearchable, position !== null]);
    useEffect(() => {
        if (!isOpen || activeIndex < 0) return;

        listRef.current
            ?.querySelector(`[data-index="${activeIndex}"]`)
            ?.scrollIntoView?.({ block: "nearest" });
    }, [activeIndex, isOpen]);
    useEffect(() => () => clearTimeout(typeaheadRef.current.timeoutId), []);

    const portalRoot = document.getElementById("portals") ?? document.body;
    const activeDescendant = isOpen && filteredOptions[activeIndex]
        ? getOptionId(activeIndex)
        : undefined;

    return (
        <div className={`select select--${variant} ${isOpen ? "select--open" : ""} ${props.className ?? ""}`}>
            <button
                aria-activedescendant={isSearchable ? undefined : activeDescendant}
                aria-controls={isOpen ? listboxId : undefined}
                aria-expanded={isOpen}
                aria-haspopup="listbox"
                aria-label={props["aria-label"]}
                className="select__trigger"
                disabled={disabled}
                id={triggerId}
                onClick={() => (isOpen ? close() : open())}
                onKeyDown={onTriggerKeyDown}
                ref={triggerRef}
                role="combobox"
                style={props.style}
                type="button"
            >
                <span className={`select__value ${selectedOption ? "" : "select__value--placeholder"}`}>
                    {selectedOption?.label ?? placeholder}
                </span>
                <PiCaretDown className="select__caret" />
            </button>
            <input
                name={props.name}
                type="hidden"
                value={selectedOption?.value ?? ""}
            />

            {isOpen && position && createPortal(
                <div
                    className="select__dropdown"
                    ref={dropdownRef}
                    style={{
                        bottom: position.bottom,
                        left: position.left,
                        maxHeight: position.maxHeight,
                        minWidth: position.width,
                        top: position.top,
                    }}
                >
                    {isSearchable && (
                        <div className="select__search">
                            <PiMagnifyingGlass />
                            <input
                                aria-activedescendant={activeDescendant}
                                aria-controls={listboxId}
                                aria-label={t("inputs.select.search")}
                                autoComplete="off"
                                onChange={onSearchChange}
                                onKeyDown={onOpenKeyDown}
                                placeholder={t("inputs.select.search")}
                                ref={searchRef}
                                type="search"
                                value={searchValue}
                            />
                        </div>
                    )}
                    <ul
                        aria-labelledby={triggerId}
                        className="select__options"
                        id={listboxId}
                        ref={listRef}
                        role="listbox"
                    >
                        {filteredOptions.length === 0 && (
                            <li className="select__empty">{t("inputs.select.noResults")}</li>
                        )}
                        {filteredOptions.map((option, index) => {
                            const isSelected = option.value === selectedOption?.value;

                            return (
                                <li
                                    aria-selected={isSelected}
                                    className={[
                                        "select__option",
                                        index === activeIndex ? "select__option--active" : "",
                                        isSelected ? "select__option--selected" : "",
                                        // Not while searching: the filtered list no longer has the two groups
                                        option.hasDividerAfter && searchValue.trim() === "" && index < filteredOptions.length - 1
                                            ? "select__option--divider"
                                            : "",
                                    ].filter(Boolean).join(" ")}
                                    data-index={index}
                                    id={getOptionId(index)}
                                    key={`${option.value}-${index}`}
                                    onClick={() => pick(option)}
                                    // Keeps the focus on the trigger / search field
                                    onMouseDown={(e) => e.preventDefault()}
                                    onMouseEnter={() => setActiveIndex(index)}
                                    role="option"
                                >
                                    <span>{option.label}</span>
                                    {isSelected && (<PiCheck className="select__check" />)}
                                </li>
                            );
                        })}
                    </ul>
                </div>,
                portalRoot,
            )}
        </div>
    );
};
