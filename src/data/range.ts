// The atlas's coverage, read from the bundled dataset at build time, so every
// label follows a dataset rebuild without a source edit. Import this from
// Astro frontmatter only: the client script reads the same values from
// dataset.json at runtime.
import { years, countries } from '../../public/dataset.json';

export const YEAR_START: number = years[0];
export const YEAR_END: number = years[years.length - 1];
/** How many years the dataset covers, both ends included. */
export const YEAR_COUNT: number = years.length;
/** "1990–2024", with an en dash. */
export const YEAR_RANGE = `${YEAR_START}–${YEAR_END}`;
export const COUNTRY_COUNT: number = countries.length;
