/** The short names of venues whose full ones run past a list's column; a name not here is short enough, or has no short form in use. */
const SHORT_NAMES: Record<string, string> = {
  "Kauffman Center for the Performing Arts": "Kauffman Center",
  "Kansas City Zoo & Aquarium": "Kansas City Zoo",
  "Kemper Museum of Contemporary Art": "Kemper Museum",
  "National WWI Museum and Memorial": "WWI Museum and Memorial",
  "Nelson-Atkins Museum of Art": "Nelson-Atkins Museum",
  "Nerman Museum of Contemporary Art": "Nerman Museum",
  "Union Station Kansas City": "Union Station",
};

/**
 * A venue's name as a list has room for it. A library that says "Library" already goes without its system ("Central
 * Library (Kansas City Public Library)"); one that does not keeps it, since "Plaza Branch" alone says nothing.
 */
export function shortVenue(name: string): string {
  return SHORT_NAMES[name] ?? name.replace(/(\bLibrary) \([^)]*\)$/, "$1");
}
