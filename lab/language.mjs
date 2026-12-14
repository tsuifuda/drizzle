export const labLanguage = value => value === "ja" ? "ja" : "en";
export const translator = language => (en, ja) => labLanguage(language) === "ja" ? ja : en;
