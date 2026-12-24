import { APP_NAME } from "@/constants";

export const fr = {
    translation: {
        actions: {
            add: "Ajouter",
			apply: "Appliquer",
			cancel: "Annuler",
			close: "Fermer",
            confirm: "Confirmer",
			delete: "Supprimer",
            download: "Télécharger",
			edit: "Modifier",
            editOnDoubleClick: "Cliquez deux fois pour éditer",
            retry: "Réessayer",
            save: "Sauvegarder",
            search: "Rechercher",
			translate: "Traduire",
            update: "Mettre à jour",
            workspaces: {
                create: "Créer mon espace de travail",
            },
        },
        auth: {
            dataLossWarning: "Sans votre mot de passe ni votre clé de récupération, vos documents ne peuvent pas être récupérés : personne, pas même InterPrep, ne peut les déchiffrer.",
            email: {
                label: "Email",
                placeholder: "exemple@mail.com",
                requirements: {
                    main: "Email doit être une adresse email valide",
                },
            },
            errors: {
                already_exists: "Un autre compte utilise déjà cette addresse email.",
                invalid_recovery_key: "Ce n'est pas une clé de récupération valide : elle compte 26 lettres et chiffres (les tirets et espaces sont ignorés)",
                password_is_email: "Votre mot de passe doit être différent de votre email",
                password_mismatch: "Les deux mots de passe sont différents",
                password_too_long: "Votre mot de passe doit contenir au plus 128 caractères",
                password_too_short: "Votre mot de passe doit contenir au moins 12 caractères",
                recovery_failed: "La récupération a échoué : vérifiez votre email et votre clé de récupération",
                unknown: "Une erreur est survenue, veuillez réessayer",
                wrong_credentials: "Identifiants incorrects",
            },
            locked: {
                explanations: "Afin de garantir la sécurité de vos données, veuillez entrer votre mot de passe pour débloquer votre session.",
                title: "Session bloquée",
            },
            password: {
                label: "Mot de passe",
                placeholder: "********",
                requirements: {
                    main: "Un mot de passe valide :",
                    conditions: {
                        "0": "contient entre {{min}} et {{max}} caractères (une phrase se retient facilement)",
                        "1": "est différent de votre email",
                    },
                },
            },
            recovery: {
                backToSignin: "Retour à la connexion",
                confirmPassword: "Confirmez le nouveau mot de passe",
                explanations: "Entrez votre email et la clé de récupération sauvegardée à la création de votre compte (ou la dernière générée) : vous choisirez un nouveau mot de passe et conserverez tous vos documents.",
                newPassword: "Nouveau mot de passe",
                recoveryKey: "Votre clé de récupération",
                recoveryKeyPlaceholder: "XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XX",
                submit: "Définir mon nouveau mot de passe",
                title: "Mot de passe oublié",
            },
            recoveryKey: {
                confirmation: "J'ai sauvegardé ma clé de récupération",
                continue: "Continuer",
                copied: "Copiée",
                copy: "Copier",
                download: "Télécharger (.txt)",
                explanations: "Cette clé de récupération est le seul moyen de retrouver vos documents si vous oubliez votre mot de passe. Conservez-la comme un mot de passe (gestionnaire de mots de passe, copie imprimée) : elle n'est affichée qu'une seule fois.",
                fileContent: "Clé de récupération InterPrep. Avec votre email, elle permet de définir un nouveau mot de passe sans perdre vos documents si vous oubliez le vôtre. Gardez-la secrète et en lieu sûr, comme un mot de passe.",
                label: "Clé de récupération",
                recoveryNotice: "Votre nouveau mot de passe est défini. La clé de récupération utilisée ne fonctionne plus : voici la nouvelle.",
                replacementNotice: "Votre ancienne clé de récupération ne fonctionne plus : voici la nouvelle.",
                title: "Votre clé de récupération",
            },
            signin: "Connexion",
            signingIn: "Me connecter",
            signingUp: "Créer mon compte",
            signout: "Me déconnecter",
            signup: "Inscription",
            toRecovery: "Mot de passe oublié ?",
            toSignin: "J'ai déjà un compte",
            toSignup: "Me créer un compte",
        },
        colorPanel: {
            creation: {
                action: "Créer une palette de couleur",
                title: "Création d'une palette de couleur"
            },
			colorPanels: {
				tips: "Astuce : utilisez des couleurs sémantiques pour mettre en évidence des structures grammaticales spécifiques dans vos transcriptions.",
				title: "Palettes de couleur",
			},
            colors: {
                duplicate: "Ce nom est déjà utilisé dans la palette",
                label: "Définis tes couleurs",
                placeholder: "Sources",
            },
			colorTitle: "Titre de la couleur",
            errors: {
                create: "La palette de couleur n’a pas pu être créée. Vérifie ta connexion et réessaie.",
                delete: "La palette de couleur n’a pas pu être supprimée. Vérifie ta connexion et réessaie.",
                load: "Les palettes de couleur n’ont pas pu être chargées. Vérifie ta connexion et réessaie.",
                update: "La palette de couleur n’a pas pu être enregistrée. Vérifie ta connexion et réessaie.",
            },
            missing: "Aucune palette de couleur n'a été trouvée",
			subtitle: "Définissez vos marqueurs de couleur personnalisés pour une meilleure organisation visuelle.",
			title: "Palette de couleur",
            titles: {
                label: "Défini un titre",
                placeholder: "Palette par défaut",
            },
            update: {
                title: "Modifies ta palette de couleur.",
            },
            used: "Palette de couleur utilisée: {{name}}",
        },
        commons: {
			all: "Tout",
            createdAt: "Créé le {{date}}",
            unreadableItem: "Élément illisible",
        },
        files: {
            "context-menu": {
                delete: "Supprimer le fichier",
				language: "Définir la langue du fichier",
                rename: "Renommer le fichier",
            },
            editor: {
                "context-menu": {
                    highlight: "Surligner la sélection",
                    note: "Créer une note à partir de la sélection",
                    underline: "Souligner la sélection",
                    vocabulary: "Ajouter au vocabulaire",
                },
                errors: {
                    display: "Ce PDF n'a pas pu être affiché. Le fichier est peut-être endommagé ou dans un format non pris en charge.",
                },
                tools: {
                    backward: "Retour en arrière",
                    brush: "Pinceau",
                    close: "Fermer la palette d'outils",
                    color: "Changer la couleur",
                    drag: "Déplacer la palette d'outils",
                    forward: "Avancer",
                    highlight: "Surligner",
                    horizontal: "Afficher horizontalement",
                    nextPage: "Page suivante",
                    note: "Ajouter une note",
                    open: "Ouvrir la palette d'outils",
                    previousPage: "Page précédente",
                    underline: "Souligner",
                    vertical: "Afficher verticalement",
                    vocabulary: "Ajouter au vocabulaire"
                }
            },
            unsupported: "{{type}} sera supporté prochainement",
        },
        folders: {
            close_one: "Fermer le dossier",
            close_other: "Fermer tous les dossiers",
            "context-menu": {
                create: "Nouveau dossier",
                delete: "Supprimer le dossier",
                rename: "Renommer le dossier",
            },
            download_one: "Télécharger le dossier",
            download_other: "Télécharger les dossiers",
            empty: "Aucuns fichiers dans cette préparation",
            label: "Dossiers",
			languages: {
				tree: {
					access: "Définir la langue des fichiers",
					mandatory: `Veuillez définir une langue au fichier "{{targetedFileName}}" avant de commencer à remplir votre table de vocabulaire`,
					optional: "Veuillez définir une langue pour chacun des fichiers",
				},
			},
        },
        inputs: {
            folders: {
                empty: "<default>Glissez-déposez un dossier ici</default><default>(fichiers supportés: pdf)</default>",
                unselected: "Sélectionnez un fichier pour afficher son contenu",
                unsupported: "Type de fichier non supporté. Types de fichier supportés: ",
            },
            languages: {
                add: "Ajouter une langue",
            },
            notRequired: "Facultatif",
            password: {
                hide: "Masquer le mot de passe",
                show: "Afficher le mot de passe",
            },
            select: {
                noResults: "Aucun résultat",
                search: "Rechercher…",
            },
        },
        navigation: {
            buttons: {
                dictionary: "Dictionnaire",
                home: "Accueil",
                preparations: "Préparations",
                settings: "Paramètres",
            },
        },
        notes: {
            add: "Ajouter une note",
            groupHeader_one: "<default><strong>{{count}}</strong> note créée</default>",
            groupHeader_other: "<default><strong>{{count}}</strong> notes crées</default>",
            navigate: "Naviguer vers la note",
            placeholder: "Ecris ta note",
            readOnClick: "Cliquer pour afficher l'entièreté.",
        },
        onBoarding: {
            title: `<default>Bienvenue sur <title>${APP_NAME}</title></default`,
            subtitle: "L'outil professionnel pour travailler avec les langues",
        },
        onConstruction: "Serveurs en construction",
        preparations: {
            titleLabel: "Titre de la préparation",
            untitled: "Nouvelle préparation",
            backToList: "Retour à la liste des préparations",
            empty: "Aucunes préparations trouvées",
            errors: {
                load: "Les préparations n’ont pas pu être chargées. Vérifie ta connexion et réessaie.",
                open: "Cette préparation n’a pas pu être ouverte. Vérifie ta connexion et réessaie.",
            },
            new: "Créer une préparation",
            save: "Sauver la préparation",
            saveError: "La préparation n'a pas pu être entièrement sauvegardée. Vos modifications sont conservées : sauvegardez à nouveau pour réessayer.",
            stats: {
                files: "<default><strong>{{amount}}</strong> fichiers</default>",
                terms: "<default><strong>{{amount}}</strong> termes de vocabulaires</default>",
            },
        },
		settings: {
			language: "Langue",
			mail: "Adresse email",
			password: {
				confirm: "Confirmez le nouveau mot de passe",
				current: "Mot de passe actuel",
				new: "Nouveau mot de passe",
				submit: "Changer mon mot de passe",
				success: "Votre mot de passe a été changé.",
				title: "Changer de mot de passe",
			},
			recoveryKey: {
				createdAt: "Clé de récupération créée le {{date}}",
				current: "Mot de passe actuel",
				explanations: "Générer une nouvelle clé de récupération rend la précédente inutilisable. Il vous sera demandé de sauvegarder la nouvelle.",
				none: "Pas encore de clé de récupération : déconnectez-vous puis reconnectez-vous pour en créer une",
				submit: "Générer une nouvelle clé de récupération",
				title: "Clé de récupération",
			},
			theme: "Thème",
			wrongCurrentPassword: "Votre mot de passe actuel est incorrect",
		},
        views: {
            notFound: {
                title: "Oops, on s'est perdu ?",
                buttonLabel: "Retour en sécurité"
            },
        },
        vocabulary: {
			conditions: {
				backToLine: "Les retours à la ligne",
				length: "Les chaînes de caractères trop longue ({{max}} caractères maximum)",
				punctuation: "Certains caractères de ponctuation ({{ list }})",
				sourceMismatch: "Les modifications apportées au texte sélectionné ne correspondent pas au fichier source",
				title: "La grille de vocabulaire est pensée pour accepter des mots ou des expressions, c'est pourquoi elle ne tolère pas:",
				words: "Un trop grand nombre de mots ({{ max }} maximum)"
			},
			confirmation: "Veuillez confirmer les informations suivantes avant de récupérer les traductions",
            empty: "Pas de vocabulaire généré pour le moment",
            errors: {
                dictionary: "Le dictionnaire n’a pas pu être chargé. Vérifie ta connexion et réessaie.",
                translation: "La traduction automatique a échoué : tu peux saisir les traductions toi-même.",
            },
			expression: "Texte sélectionné",
            filterLabel: "Colonne sur laquelle appliquer le filtre",
            label: "Vocabulaire",
			origin: "Langue d'origine",
            placeholders: {
                cell: "Traduis {{ word }} ({{ language }})",
                search: "Rechercher dans le vocabulaire généré",
            },
        },
        workspaces: {
			create: {
				inputs: {
					colorPanels: {
						label: "Séléctionnes une palette de couleur (optionnel)"
					},
					languages: {
						label: "Langues de l'espace de travail"
					},
					title: {
						label: "Titre",
						placeholder: "Économie"
					},
				},
				errors: {
					failed: "L’espace de travail n’a pas pu être créé. Vérifie ta connexion et réessaie.",
				},
				subtitle: "Crées un environnement d’interprétation ciblé",
				title: "Nouvel espace de travail",
			},
			encryption: "Les données des espaces de travail sont chiffrées de bout en bout",
			errors: {
				remove: "L’espace de travail n’a pas pu être supprimé. Vérifie ta connexion et réessaie.",
				update: "L’espace de travail n’a pas pu être enregistré. Vérifie ta connexion et réessaie.",
			},
			kpis: {
				preparations_one: "Préparation",
				preparations_other: "Préparations",
				terms_one: "Terme de vocabulaire",
				terms_other: "Termes de vocabulaire",
			},
			list: "Espaces de travail existants",
			new: "Créer un nouvel espace de travail",
            onboarding: {
                inputs: {
                    title: {
                        label: "Définissez un titre à votre espace de travail",
                        errorMessages: {
                            length: "La longueur du titre doit être comprise entre 3 et 45 caractères.",
                        },
                    },
                    "work-languages": {
                        label: "Définissez les langues avec lesquelles vous pratiquez",
                        errorMessages: {
                            length: "Sélectionnez deux langues minimum",
                        },
                    },
                    "native-language": {
                        label: "Choisissez-en une en tant que langue maternelle.",
                    },
                },
                title: "Crées ton environnement de travail personnalisé.",
            },
			selector: {
				selected: "Espace de travail actuel",
				unselected: "Aller dans l'espace de travail",
			},
            stats: {
                encyclopedy_one: "{{count}} définition dans l'encyclopédie",
                encyclopedy_other: "{{count}} définitions dans l'encyclopédie",
                preparation_one: "{{count}} préparation",
                preparation_other: "{{count}} préparations",
                vocabulary_one: "{{count}} mot de vocabulaire généré",
                vocabulary_other: "{{count}} mots de vocabulaire générés",
            },
			title: "Espaces de travail",
        },
    },
};
