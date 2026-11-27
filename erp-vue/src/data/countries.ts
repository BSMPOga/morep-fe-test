import raw from "./countries.json";

export interface Country {
	code: string;
	name: string;
	currency: { code: string; name: string; symbol: string };
}

// The file lists a few countries twice with identical data, so keep one entry per ISO code, sorted by name.
const byCode = new Map<string, Country>();
for (const country of raw as Country[]) {
	if (!byCode.has(country.code)) {
		byCode.set(country.code, country);
	}
}

export const countries: Country[] = [...byCode.values()].sort((a, b) => a.name.localeCompare(b.name));

export const countryByCode = (code: string): Country | undefined => byCode.get(code);
