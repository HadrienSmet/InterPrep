import { en } from "@/i18n/translations/en";
import { fr } from "@/i18n/translations/fr";

/**
 * The app's own translation files: specs query labels through them, so a copy change never breaks a test
 * and a missing / untranslated key does.
 */
export const EN = en.translation;
export const FR = fr.translation;
