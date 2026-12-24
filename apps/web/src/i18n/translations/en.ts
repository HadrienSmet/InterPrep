import { APP_NAME } from "@/constants";

export const en = {
    translation: {
        actions: {
            add: "Add",
			apply: "Apply",
			cancel: "Cancel",
			close: "Close",
            confirm: "Confirm",
			delete: "Delete",
            download: "Download",
			edit: "Edit",
            editOnDoubleClick: "Double click to edit",
            retry: "Try again",
            save: "Save",
            search: "Search",
			translate: "Translate",
            update: "Update",
            workspaces: {
                create: "Create work space",
            },
        },
        auth: {
            dataLossWarning: "Without your password or your recovery key, your documents cannot be recovered: nobody, not even InterPrep, can decrypt them.",
            email: {
                label: "Email",
                placeholder: "example@mail.com",
                requirements: {
                    main: "Email must be a valid mail adress",
                },
            },
            errors: {
				already_exists: "An other account already uses that email adress",
                invalid_recovery_key: "This is not a valid recovery key: it has 26 letters and digits (hyphens and spaces are ignored)",
                password_is_email: "Your password must be different from your email",
                password_mismatch: "The two passwords are different",
                password_too_long: "Your password must have at most 128 characters",
                password_too_short: "Your password must have at least 12 characters",
                recovery_failed: "Recovery failed: check your email and your recovery key",
                unknown: "Something went wrong, please try again",
                wrong_credentials: "Wrong credentials",
            },
            locked: {
                explanations: "To ensure the safety of your data, please provide your password to unlock the sessions.",
                title: "Session locked",
            },
            password: {
                label: "Password",
                placeholder: "********",
                requirements: {
                    main: "A valid password:",
                    conditions: {
                        "0": "has between {{min}} and {{max}} characters (a sentence is easy to remember)",
                        "1": "is different from your email",
                    },
                },
            },
            recovery: {
                backToSignin: "Back to sign in",
                confirmPassword: "Confirm the new password",
                explanations: "Enter your email and the recovery key you saved when you created your account (or the last one generated): you will choose a new password and keep all your documents.",
                newPassword: "New password",
                recoveryKey: "Your recovery key",
                recoveryKeyPlaceholder: "XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XX",
                submit: "Set my new password",
                title: "Forgotten password",
            },
            recoveryKey: {
                confirmation: "I have saved my recovery key",
                continue: "Continue",
                copied: "Copied",
                copy: "Copy",
                download: "Download (.txt)",
                explanations: "This recovery key is the only way to get your documents back if you forget your password. Store it like a password (password manager, printed copy): it is shown only once.",
                fileContent: "InterPrep recovery key. With your email, it lets you set a new password without losing your documents if you forget yours. Keep it secret and safe, like a password.",
                label: "Recovery key",
                recoveryNotice: "Your new password is set. The recovery key you used no longer works: here is your new one.",
                replacementNotice: "Your previous recovery key no longer works: here is your new one.",
                title: "Your recovery key",
            },
            signin: "Sign in",
            signingIn: "Log in",
            signingUp: "Create my account",
            signout: "Log out",
            signup: "Sign up",
            toRecovery: "Forgot your password?",
            toSignin: "I already have an account",
            toSignup: "Create an account",
        },
        colorPanel: {
            creation: {
                action: "Create a color panel",
                title: "Color panel creation"
            },
			colorPanels: {
				tips: "Tip: Use semantic colors to highlight specific grammar structures in your transcripts.",
				title: "Color panels",
			},
            colors: {
                duplicate: "This name is already used in the panel",
                label: "Color panel colors",
                placeholder: "Sources",
            },
            colorTitle: "Color title",
            errors: {
                create: "The color panel could not be created. Check your connection and try again.",
                delete: "The color panel could not be deleted. Check your connection and try again.",
                load: "The color panels could not be loaded. Check your connection and try again.",
                update: "The color panel could not be saved. Check your connection and try again.",
            },
            missing: "No color panel found",
			subtitle: "Define your custom color markers for better visual organization.",
			title: "Color panel",
            titles: {
                label: "Color panel title",
                placeholder: "Default color panel",
            },
            update: {
                title: "Update your color panel",
            },
            used: "Color panel used: {{name}}",
        },
        commons: {
			all: "All",
            createdAt: "Created at {{date}}",
            unreadableItem: "Unreadable item",
        },
        files: {
            "context-menu": {
                delete: "Delete the file",
				language: "Define the language of the file",
                rename: "Rename the file",
            },
            editor: {
                "context-menu": {
                    highlight: "Highlight the selection",
                    note: "Create a note from selection",
                    underline: "Underline the selection",
                    vocabulary: "Add to vocabulary",
                },
                errors: {
                    display: "This PDF could not be displayed. The file may be damaged or in an unsupported format.",
                },
                tools: {
                    backward: "Backward",
                    brush: "Brush",
                    close: "Close",
                    color: "Change color",
                    drag: "Drag",
                    forward: "Forward",
                    highlight: "Highlight",
                    horizontal: "Horizontal display",
                    nextPage: "Next page",
                    note: "Add a note",
                    open: "Open",
                    previousPage: "Previous page",
                    underline: "Underline",
                    vertical: "Vertical display",
                    vocabulary: "Add to vocabulary",
                }
            },
            unsupported: "{{type}} will be supported soon",
        },
        folders: {
            close_one: "Close the folder",
            close_other: "Close all the folders",
            "context-menu": {
                create: "Create new folder",
                delete: "Delete the folder",
                rename: "Rename the folder",
            },
            download_one: "Download the folder",
            download_other: "Download the folders",
            empty: "No files in this preparation",
            label: "Folders",
			languages: {
				tree: {
					access: "Define files's language",
					optional: "Define a language for each files",
					mandatory: `Please define the language of "{{targetedFileName}}" before filling your vocabulary table`
				},
			},
        },
        inputs: {
            folders: {
                empty: "<default>Drag and drop you folder here</default><default>(files supported: pdf)</default>",
                unselected: "Select a file to see his content",
                unsupported: "Type of file not supported. Supported type of files: ",
            },
            languages: {
                add: "Add a language",
            },
            notRequired: "Not required",
            password: {
                hide: "Hide password",
                show: "Show password",
            },
            select: {
                noResults: "No results",
                search: "Search…",
            },
        },
        navigation: {
            buttons: {
                dictionary: "Dictionary",
                home: "Home",
                preparations: "Preparations",
                settings: "Settings",
            },
        },
        notes: {
            add: "Add a note",
            groupHeader_one: "<default><strong>{{count}}</strong> created note</default>",
            groupHeader_other: "<default><strong>{{count}}</strong> created notes</default>",
            navigate: "Navigate to note",
            placeholder: "Fill the note",
            readOnClick: "Click to see the whole note.",
        },
        onBoarding: {
            title: `<default>Welcome on <title>${APP_NAME}</title></default`,
            subtitle: "The professional tool to work with languages",
        },
        onConstruction: "Servers under construction",
        preparations: {
            titleLabel: "Preparation title",
            untitled: "New preparation",
            backToList: "Back to preparations list",
            empty: "No preparations found",
            errors: {
                load: "The preparations could not be loaded. Check your connection and try again.",
                open: "This preparation could not be opened. Check your connection and try again.",
            },
            new: "Create new preparation",
            save: "Save preparation",
            saveError: "The preparation could not be fully saved. Your changes are kept: save again to retry.",
            stats: {
                files: "<default><strong>{{amount}}</strong> files</default>",
                terms: "<default><strong>{{amount}}</strong> vocabulary terms</default>",
            },
        },
		settings: {
			language: "Language",
			mail: "Email address",
			password: {
				confirm: "Confirm the new password",
				current: "Current password",
				new: "New password",
				submit: "Change my password",
				success: "Your password has been changed.",
				title: "Change password",
			},
			recoveryKey: {
				createdAt: "Recovery key created on {{date}}",
				current: "Current password",
				explanations: "Generating a new recovery key makes the previous one stop working. You will be asked to save the new one.",
				none: "No recovery key yet: sign out and sign in again to create one",
				submit: "Generate a new recovery key",
				title: "Recovery key",
			},
			theme: "Theme",
			wrongCurrentPassword: "Your current password is not correct",
		},
        views: {
            notFound: {
                title: "Oops, someone got lost?",
                buttonLabel: "Back to safety"
            },
        },
        vocabulary: {
			conditions: {
				backToLine: "Line breaks",
				length: "Strings that are too long (maximum {{max}} characters)",
				punctuation: "Certain punctuation characters ({{list}})",
				sourceMismatch: "The changes made to the selected text do not match the source file.",
				title: "The vocabulary grid is designed to accept words or short expressions, which is why it does not allow:",
				words: "Too many words (maximum {{max}})"
			},
			confirmation: "Please confirm the following informations before retrieving the translations",
            empty: "No vocabulary generated yet",
            errors: {
                dictionary: "The dictionary could not be loaded. Check your connection and try again.",
                translation: "The automatic translation failed: you can fill in the translations yourself.",
            },
			expression: "Selected text",
            filterLabel: "Column on wich to apply the filter",
            label: "Vocabulary",
			origin: "Origin language",
            placeholders: {
                cell: "Translate {{ word }} ({{ language }})",
                search: "Search in the generated vocabulary",
            },
        },
        workspaces: {
			create: {
				inputs: {
					colorPanels: {
						label: "Select a color panel (optional)"
					},
					languages: {
						label: "workspace languages"
					},
					title: {
						label: "workspace title",
						placeholder: "Economy"
					},
				},
				errors: {
					failed: "The workspace could not be created. Check your connection and try again.",
				},
				subtitle: "Create a focused interpretation environment",
				title: "New Workspace",
			},
			encryption: "All workspaces data encrypted end-to-end",
			errors: {
				remove: "The workspace could not be deleted. Check your connection and try again.",
				update: "The workspace could not be saved. Check your connection and try again.",
			},
			kpis: {
				preparations_one: "Preparation",
				preparations_other: "Preparations",
				terms_one: "Vocabulary term",
				terms_other: "Vocabulary terms",
			},
			list: "Existing workspaces",
			new: "Create new workspace",
            onboarding: {
                title: "Create your custom workspace",
                inputs: {
                    title: {
                        label: "Define a title for your work space.",
                        errorMessages: {
                            length: "Title length must be between 3 and 45 characters.",
                        },
                    },
                    "work-languages": {
                        label: "Define the languages you are working with.",
                        errorMessages: {
                            length: "Select at least two languages.",
                        },
                    },
                    "native-language": {
                        label: "Pick one of those to define your native language.",
                    },
                },
            },
			selector: {
				selected: "Current workspace",
				unselected: "Move to workspace",
			},
            stats: {
                encyclopedy_one: "{{count}} definition in the encyclopedy",
                encyclopedy_other: "{{count}} definitions in the encyclopedy",
                preparation_one: "{{count}} preparation",
                preparation_other: "{{count}} preparations",
                vocabulary_one: "{{count}} word generated in the vocabulary",
                vocabulary_other: "{{count}} words generated in the vocabulary",
            },
			title: "Workspaces",
        },
    },
};
