// The manual lookup page (Q-074b): reads the newest published catalogue and answers one brand and
// one model from the page's own address: `?brand=&model=&lang=` (`kind`, `brandId`) and, after it,
// the user's `#country=XX`, which the browser does not send to the page's host. Without it the country
// comes from the browser's time zone and languages, read in the browser and sent nowhere.
//
// A pure core and a thin shell. The core is the exported functions below `main`'s line: no
// `document`, no `fetch`; it ports the app's rules in core:domain (`CatalogueKey`, `CatalogueData`,
// `FindInCatalogue`, `ManualFiles.foundManuals`, `ManualSearch`) and `catalogue/site/test/vectors.json`
// pins both sides, so a rule changed on one side fails the other's test. The shell reads the
// address, fetches the page's own `data/` files and draws with `textContent` only: nothing from the
// address or the catalogue ever becomes markup, and a link's `href` is set only after it parses as
// `http:` or `https:` (the brief's decision 6).

/** The request form's address (Tally, owner decision 2026-10-05); while empty no request button is drawn. */
export const REQUEST_FORM = "";

const SLOT = "{model}";
const ENGLISH = "en";
const KINDS = ["MANUAL", "SUPPORT_PAGE"];
// A brand's `videoChannels` and a row's `videos` (catalogue/README.md) are not links: the page reads
// only `links`, so both lists are tolerated and shown nowhere (the app draws them).
const WEB_SEARCH = "https://www.google.com/search?q=";
// The select's "another country" and its `#country=`: ISO 3166's "unknown", which no page is marked for.
const OTHER_COUNTRY = "ZZ";

// Kotlin's `Char.isWhitespace` on the JVM: `Character.isWhitespace || Character.isSpaceChar`, which
// is every Zs, Zl and Zp character plus the ASCII controls 9 to 13 and 28 to 31. JavaScript's own
// `trim` differs (it keeps 28 to 31 and drops U+FEFF), so `String.trim` is not used anywhere here.
const KT_WHITESPACE = /^[\p{Zs}\p{Zl}\p{Zp}\t\n\v\f\r\u001C-\u001F]$/u;
// Java's `\s` without UNICODE_CHARACTER_CLASS, which `CatalogueTransforms`' `Regex("\\s+")` is.
const JAVA_WHITESPACE_RUN = /[ \t\n\v\f\r]+/g;
// `Char.isLetter` and `Char.isLetterOrDigit` per UTF-16 unit: a surrogate half is neither, so a
// letter outside the BMP is dropped exactly as Kotlin drops it.
const LETTER = /^\p{L}$/u;
const LETTER_OR_DIGIT = /^[\p{L}\p{Nd}]$/u;
const MODEL_CODE = /^[A-Za-z0-9/._-]*$/;
const UNRESERVED = /^[A-Za-z0-9._~-]$/;

/** Kotlin's `String.trim()`. */
export function ktTrim(text) {
  let start = 0;
  let end = text.length;
  while (start < end && KT_WHITESPACE.test(text[start])) start++;
  while (end > start && KT_WHITESPACE.test(text[end - 1])) end--;
  return text.slice(start, end);
}

const isBlank = (text) => text == null || ktTrim(text) === "";

function keepUnits(text, pattern) {
  let out = "";
  for (let i = 0; i < text.length; i++) if (pattern.test(text[i])) out += text[i];
  return out;
}

function firstWord(text) {
  const trimmed = ktTrim(text ?? "");
  const space = trimmed.indexOf(" ");
  return space < 0 ? trimmed : trimmed.slice(0, space);
}

/** `CatalogueKey.ofPlainModel`: letters and digits, upper case (`toUpperCase` is locale-free, as `Locale.ROOT`); "+" dropped. */
export function plainModelKey(text) {
  return keepUnits(text ?? "", LETTER_OR_DIGIT).toUpperCase();
}

/** `CatalogueKey.ofModel`: each "+" read as PLUS, then `plainModelKey`. */
export function modelKey(text) {
  return plainModelKey((text ?? "").replaceAll("+", "PLUS"));
}

/** `BrandForModel.TYPED_MAKER_MIN_KEY_LENGTH`: the shortest key that replaces a typed maker naming no brand. */
const TYPED_MAKER_MIN_KEY_LENGTH = 4;

/** `CatalogueKey.ofWholeName`. */
export function wholeNameKey(text) {
  return plainModelKey(text).toLowerCase();
}

/** `CatalogueKey.ofBrand`: the first word's letters and digits, lower case. */
export function brandKey(text) {
  return keepUnits(firstWord(text), LETTER_OR_DIGIT).toLowerCase();
}

/** `CatalogueKey.brandKeys`: whole name, first word, the first word's letters; in that order, distinct, none empty. */
export function brandKeys(text) {
  const letters = keepUnits(firstWord(text), LETTER).toLowerCase();
  return [...new Set([wholeNameKey(text), brandKey(text), letters])].filter((key) => key !== "");
}

/** `CatalogueData`'s `BrandIndex` of one pool: the first claimant keeps a key, and a whole name outranks a shortened one. */
function nameIndex(brands) {
  const whole = new Map();
  const shortened = new Map();
  for (const brand of brands) {
    for (const name of brand.names ?? []) {
      const key = wholeNameKey(name);
      if (key !== "" && !whole.has(key)) whole.set(key, brand);
    }
  }
  for (const brand of brands) {
    for (const name of brand.names ?? []) {
      for (const key of brandKeys(name)) if (!shortened.has(key)) shortened.set(key, brand);
    }
  }
  return { whole, shortened };
}

/** `CatalogueData`'s four pools: the car makers, the motorcycle makers, every vehicle maker and the rest. */
export function brandIndex(brands) {
  const all = brands ?? [];
  const makes = (brand) => brand.vehicles ?? [];
  return {
    car: nameIndex(all.filter((brand) => makes(brand).includes("car"))),
    motorcycle: nameIndex(all.filter((brand) => makes(brand).includes("motorcycle"))),
    vehicle: nameIndex(all.filter((brand) => makes(brand).length > 0)),
    rest: nameIndex(all.filter((brand) => makes(brand).length === 0)),
  };
}

/** `BrandPreference` by the address's `kind`: the pools it reads, in order; no kind is the rest first. */
const POOLS = new Map([
  ["car", ["car"]],
  ["motorcycle", ["motorcycle"]],
  ["vehicle-first", ["vehicle", "rest"]],
]);
const REST_FIRST = ["rest", "vehicle"];

/** A shortened key meeting a shortened key counts only for text that begins with a whole key of that brand (or is it). */
function namedIn(index, manufacturer) {
  const typed = wholeNameKey(manufacturer);
  for (const key of brandKeys(manufacturer)) {
    const brand = index.whole.get(key);
    if (brand) return brand;
    const meets = index.shortened.get(key);
    if (meets && (key === typed || meets.names.some((name) => typed.startsWith(wholeNameKey(name))))) return meets;
  }
  return null;
}

/**
 * `CatalogueData.brandOf`: the first pool of `kind` that names a brand wins.
 * The page has no item name, so `FindInCatalogue.chooseBrand`'s fallback to it does not exist here.
 */
export function brandOf(index, manufacturer, kind = null) {
  for (const pool of POOLS.get(kind) ?? REST_FIRST) {
    const brand = namedIn(index[pool], manufacturer);
    if (brand) return brand;
  }
  return null;
}

/** What the address asks beside the maker and the model; an unknown `kind` is no kind. */
export function addressOptions(params) {
  const kind = params.get("kind");
  return { kind: POOLS.has(kind) ? kind : null, brandId: params.get("brandId") };
}

/**
 * The user's country from the address's fragment, which the browser does not send to the host: two
 * letters A to Z once trimmed and upper-cased, else `null`; anything else in the fragment is ignored.
 */
export function fragmentCountry(hash) {
  const code = ktTrim(new URLSearchParams(hash.replace(/^#/, "")).get("country") ?? "").toUpperCase();
  return /^[A-Z]{2}$/.test(code) ? code : null;
}

/** The region of the first language tag that carries one, two letters; `null` for none. */
function languageRegion(languages) {
  for (const tag of languages ?? []) {
    try {
      const { region } = new Intl.Locale(tag);
      if (/^[A-Z]{2}$/.test(region ?? "")) return region;
    } catch {
      // Not a language tag: the next one.
    }
  }
  return null;
}

/** Whether the browser runs on Windows: the platform hint where there is one, else the user agent. */
export function isWindows(browser) {
  return (browser.userAgentData?.platform ?? browser.userAgent ?? "").includes("Windows");
}

/** A zone's wall clock on 15 January and 15 July of this year; `null` for a zone `Intl` does not know. */
function zoneClock(timeZone) {
  try {
    const format = new Intl.DateTimeFormat("en-US", { timeZone, dateStyle: "short", timeStyle: "short" });
    const year = new Date().getFullYear();
    return [0, 6].map((month) => format.format(Date.UTC(year, month, 15, 12))).join(" ");
  } catch {
    return null;
  }
}

/** Whether a zone of [country] in [table] keeps the clock of [timeZone]. */
function sharesClock(timeZone, country, table) {
  const own = zoneClock(timeZone);
  return Object.entries(table.zones).some(([zone, [of]]) => of === country && zoneClock(zone) === own);
}

/**
 * The visitor's country without one in the address: the time zone's by `zones.json` ([table]); without a
 * zone in the table, the first language region; `null` for neither. On Windows the zone comes from the
 * system's zone id and region, and a region outside the zone's group gets the group's default zone: so
 * for a default zone a differing language region wins when it is of that group or has a zone with the
 * same clock. Any other zone, and any zone off Windows, says the country.
 */
export function visitorCountry(timeZone, languages, table, windows) {
  const region = languageRegion(languages);
  const row = table?.zones && Object.hasOwn(table.zones, timeZone ?? "") ? table.zones[timeZone] : null;
  if (!row) return region;
  const [country, group] = row;
  if (!windows || !table.defaults.includes(timeZone)) return country;
  return table.groups[group]?.includes(region) || sharesClock(timeZone, region, table) ? region : country;
}

/** Every country that a page of [brand] is marked for, sorted. */
export function brandCountries(brand) {
  const pages = ["supportPage", "searchPage", "finderPage"].flatMap((kind) => [brand?.[kind], ...(brand?.[`${kind}s`] ?? [])]);
  return [...new Set(pages.map((page) => (page?.country ?? "").toUpperCase()).filter((country) => country !== ""))].sort();
}

/** An address of the page itself: the country goes after the `#`, never into the query. */
const ownAddress = (params, country) => `?${params.toString()}${country ? `#country=${country}` : ""}`;

/** `CatalogueData.rowsByBrand` for one brand file: a row's model and aliases, the first spelling to claim a key keeps it. */
export function rowIndex(brandFile, brandId) {
  const index = new Map();
  for (const row of brandFile?.models ?? []) {
    if (row.brand !== brandId) continue;
    for (const spelling of [row.model ?? "", ...(row.aliases ?? [])]) {
      const key = modelKey(spelling);
      if (key !== "" && !index.has(key)) index.set(key, row);
    }
  }
  return index;
}

/**
 * `CatalogueData.brandsOfModel` over the published `data/keys.json` ({ KEY: [brand id, ...] }): the
 * ids the model's key sits under, else its plain key's, sorted; none for an empty key or an unlisted one.
 */
export function brandsOfModel(keys, model) {
  const under = (key) => (key !== "" && keys && Object.hasOwn(keys, key) ? keys[key] : []);
  const exact = under(modelKey(model));
  return [...(exact.length > 0 ? exact : under(plainModelKey(model)))].sort();
}

/**
 * `CatalogueData.rowOf`: `null` for an empty key; the row of the exact key, else the one row of the brand
 * whose model or alias has `model`'s plain key (none for an empty plain key or two such rows).
 */
export function rowOf(index, model) {
  const key = modelKey(model);
  if (key === "") return null;
  const exact = index.get(key);
  if (exact) return exact;
  const plain = plainModelKey(model);
  if (plain === "") return null;
  const matches = [...new Set(index.values())].filter((row) =>
    [row.model ?? "", ...(row.aliases ?? [])].some((spelling) => plainModelKey(spelling) === plain),
  );
  return matches.length === 1 ? matches[0] : null;
}

/** `CatalogueTransforms.apply`: in order; an unknown transform is left out. */
export function applyTransforms(model, transforms) {
  return (transforms ?? []).reduce((current, transform) => {
    switch (transform) {
      case "slashToUnderscore":
        return current.replaceAll("/", "_");
      case "lowercase":
        return current.toLowerCase();
      case "uppercase":
        return current.toUpperCase();
      case "spacesToHyphens":
        return ktTrim(current).replace(JAVA_WHITESPACE_RUN, "-");
      default:
        return current;
    }
  }, model);
}

/** `CatalogueSearchPage.encodeQueryValue`: RFC 3986 unreserved kept, every other UTF-8 byte `%XX`. */
export function encodeQueryValue(value) {
  let out = "";
  for (const byte of new TextEncoder().encode(value)) {
    const char = String.fromCharCode(byte);
    out += byte < 0x80 && UNRESERVED.test(char) ? char : "%" + byte.toString(16).toUpperCase().padStart(2, "0");
  }
  return out;
}

const fill = (template, value) => (template ?? "").replaceAll(SLOT, () => value);

/**
 * `FindInCatalogue.supportPageUrl` for a typed model. The model is one the reader typed, which the
 * app stores as `CONFIRMED` (`ItemEditViewModel.toItemDraft`), so the gate is the confirmed one: the
 * typed spelling, trimmed, its slot value letters, digits and `/ - . _` only.
 */
export function supportPageUrl(brand, model) {
  const page = brand.supportPage;
  if (!page) return null;
  const code = ktTrim(model ?? "");
  if (code === "") return null;
  const slot = applyTransforms(code, page.transforms);
  return MODEL_CODE.test(slot) ? fill(page.template, slot) : null;
}

/** `FindInCatalogue.searchPageUrl`: any non-blank model, trimmed, transformed, encoded. */
export function searchPageUrl(brand, model) {
  const page = brand.searchPage;
  if (!page || isBlank(model)) return null;
  return fill(page.template, encodeQueryValue(applyTransforms(ktTrim(model), page.transforms)));
}

/** `FindInCatalogue.finderPageUrl`. */
export function finderPageUrl(brand) {
  const url = brand.finderPage?.url;
  return isBlank(url) ? null : url;
}

/** The first of a brand's single pages that builds an address: support, else search, else finder. */
function firstPage(brand, model) {
  const support = supportPageUrl(brand, model);
  if (support !== null) return { kind: "support", url: support };
  const search = searchPageUrl(brand, model);
  if (search !== null) return { kind: "search", url: search };
  const finder = finderPageUrl(brand);
  return finder === null ? null : { kind: "finder", url: finder };
}

/**
 * The one brand page `FindInCatalogue` offers; `null` for none. With a country, its entry of each
 * kind's list replaces the single, and a page marked for another country is passed over unless
 * nothing else is left; a blank or absent mark serves every country. With none, marks say nothing.
 */
export function brandPage(brand, model, country = null) {
  const chosen = ktTrim(country ?? "").toUpperCase();
  if (chosen === "") return firstPage(brand, model);
  const isOfChosen = (page) => (page?.country ?? "").toUpperCase() === chosen;
  const serves = (page) => (page && (isBlank(page.country) || isOfChosen(page)) ? page : null);
  const listed = {
    supportPage: brand.supportPages?.find(isOfChosen) ?? brand.supportPage,
    searchPage: brand.searchPages?.find(isOfChosen) ?? brand.searchPage,
    finderPage: brand.finderPages?.find(isOfChosen) ?? brand.finderPage,
  };
  const own = {
    supportPage: serves(listed.supportPage),
    searchPage: serves(listed.searchPage),
    finderPage: serves(listed.finderPage),
  };
  return firstPage(own, model) ?? firstPage(listed, model);
}

function languageRank(language, preferred) {
  if (preferred !== "" && language === preferred) return 0;
  return language === ENGLISH ? 1 : 2;
}

const kindRank = (kind) => (KINDS.includes(kind) ? KINDS.indexOf(kind) : KINDS.length);
const compareText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** `FindInCatalogue.order`: the reader's language, then `en`, then the rest; `MANUAL` first; stable. */
export function orderedLinks(links, preferredLanguage) {
  const preferred = preferredLanguage.toLowerCase();
  const rank = (link) => languageRank((link.language ?? "").toLowerCase(), preferred);
  return [...links].sort((a, b) => rank(a) - rank(b) || kindRank(a.kind) - kindRank(b.kind));
}

function fileOf(url, links, preferred) {
  const titled = links.find((link) => !isBlank(link.title));
  const languages = [...new Set(links.map((link) => (link.language ?? "").toLowerCase()))].sort(
    (a, b) => languageRank(a, preferred) - languageRank(b, preferred) || compareText(a, b),
  );
  return { url, kind: (titled ?? links[0]).kind, title: titled ? ktTrim(titled.title) : null, languages };
}

/**
 * `ManualFiles.foundManuals` as the page lists it: links of one address are one file, the files
 * that carry the reader's language first, then the rest (those with English first, then by their
 * first language's code). The sheet's per-language chips (`byLanguage`) have no counterpart here.
 */
export function foundFiles(orderedRowLinks, preferredLanguage) {
  const preferred = preferredLanguage.toLowerCase();
  const byUrl = new Map();
  for (const link of orderedRowLinks) {
    if (!byUrl.has(link.url)) byUrl.set(link.url, []);
    byUrl.get(link.url).push(link);
  }
  const files = [...byUrl].map(([url, links]) => fileOf(url, links, preferred));
  const carries = (file) => preferred !== "" && file.languages.includes(preferred);
  const others = files
    .filter((file) => !carries(file))
    .sort(
      (a, b) =>
        (a.languages.includes(ENGLISH) ? 0 : 1) - (b.languages.includes(ENGLISH) ? 0 : 1) ||
        compareText(a.languages[0], b.languages[0]),
    );
  return [...files.filter(carries), ...others];
}

/** `ManualSearch.query`: `"<manufacturer model>"` and the language's words, `null` when both are blank. */
export function webSearchQuery(manufacturer, model, words = TEXT.en.webSearchWords) {
  const subject = [manufacturer, model]
    .map((part) => (part == null ? "" : ktTrim(part)))
    .filter((part) => part !== "")
    .join(" ");
  return subject === "" ? null : `"${subject}" ${words}`;
}

export function webSearchUrl(query) {
  return WEB_SEARCH + encodeQueryValue(query);
}

/** The request form's address with the fields filled, or `null` while [form] is empty. */
export function requestAddress(form, { brand, model, reason, url }) {
  if (!form) return null;
  const fields = { brand, model, reason };
  if (url !== undefined) fields.url = url;
  const query = Object.entries(fields)
    .map(([name, value]) => `${name}=${encodeQueryValue(value ?? "")}`)
    .join("&");
  return form + (form.includes("?") ? "&" : "?") + query;
}

/** The page's language: `lang=hr|en` from the address, else Croatian for a browser that reads `hr`. */
export function pageLanguage(param, browserLanguage) {
  if (param === "hr" || param === "en") return param;
  return (browserLanguage ?? "").toLowerCase().startsWith("hr") ? "hr" : "en";
}

/** [url] as an `http:` or `https:` address without user information, else `null`. */
export function webAddress(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const plain = (parsed.protocol === "http:" || parsed.protocol === "https:") && !parsed.username && !parsed.password;
  return plain ? parsed : null;
}

/** `ManualLinks.displayHost`: lower case, without a leading `www.`. */
export function displayHost(url) {
  const parsed = webAddress(url);
  return parsed ? parsed.hostname.toLowerCase().replace(/^www\./, "") : null;
}

/**
 * The whole answer for one brand and one model. [loadBrandFile] gives a brand's file of rows, or
 * `null` when the brand has none; it is asked only for a model with a non-empty key, as
 * `BundledManualCatalogue.rowOf` is. `options.kind` is the item's vehicle kind,
 * `options.brandId` a brand the reader picked, which is the brand without a look-up by name, and
 * `options.country` the user's country, which chooses the brand page; without one, `options.loadCountry`
 * is asked, only for a brand with country pages. A brand not in `catalogue.modelFiles` has no file to
 * ask for; a catalogue without that list asks.
 */
export async function lookup(catalogue, loadBrandFile, manufacturer, model, language, loadKeys = null, options = {}) {
  const searchQuery = webSearchQuery(manufacturer, model, TEXT[language]?.webSearchWords);
  const index = brandIndex(catalogue.brands);
  const files = new Map();
  const listed = Array.isArray(catalogue.modelFiles) ? catalogue.modelFiles : null;
  const brandFileOf = async (id) => {
    if (modelKey(model) === "" || (listed && !listed.includes(id))) return null;
    if (!files.has(id)) files.set(id, await loadBrandFile(id));
    return files.get(id);
  };
  const rowFor = async (id) => {
    const file = await brandFileOf(id);
    return file ? rowOf(rowIndex(file, id), model) : null;
  };
  // `brandNamed`: a car's or a motorcycle's maker wins when it holds a row for the model; else a brand of that
  // name that does; else the maker.
  const named = async () => {
    const preferred = brandOf(index, manufacturer, options.kind);
    if (options.kind !== "car" && options.kind !== "motorcycle") return preferred;
    if (preferred && (await rowFor(preferred.id))) return preferred;
    const any = brandOf(index, manufacturer);
    return any && (await rowFor(any.id)) ? any : preferred;
  };
  let brand = (catalogue.brands ?? []).find((candidate) => candidate.id === options.brandId) ?? (await named());
  let fromModel = false;
  let brands = [];
  if (!brand && loadKeys && modelKey(model) !== "" && !brandOf(index, manufacturer)) {
    // `BrandForModel`: a maker that names no brand lets the model decide, when its key sits under one brand
    // and the maker is blank or the plain key has `TYPED_MAKER_MIN_KEY_LENGTH` characters or more.
    const candidates = brandsOfModel(await loadKeys(), model)
      .map((id) => (catalogue.brands ?? []).find((candidate) => candidate.id === id))
      .filter(Boolean);
    const modelDecides = isBlank(manufacturer) || plainModelKey(model).length >= TYPED_MAKER_MIN_KEY_LENGTH;
    if (candidates.length === 1 && modelDecides) {
      brand = candidates[0];
      fromModel = true;
    } else {
      // Two listed brands of one name: the vehicle maker's choice says that it is one.
      const nameOf = (candidate) => candidate.names?.[0] ?? candidate.id;
      brands = candidates.map((candidate) => {
        const shared = candidates.some((other) => other !== candidate && wholeNameKey(nameOf(other)) === wholeNameKey(nameOf(candidate)));
        const choice = { id: candidate.id, name: nameOf(candidate) };
        return candidate.vehicles?.length && shared ? { ...choice, vehicle: true } : choice;
      });
    }
  }
  if (!brand) {
    return { brandId: null, brandName: null, rowModel: null, files: [], brandPage: null, searchQuery, fromModel, brands, country: null };
  }
  const row = await rowFor(brand.id);
  const country =
    options.country ?? (options.loadCountry && brandCountries(brand).length > 0 ? await options.loadCountry() : null);
  return {
    brandId: brand.id,
    brandName: brand.names?.[0] ?? brand.id,
    rowModel: row?.model ?? null,
    files: foundFiles(orderedLinks(row?.links ?? [], language), language),
    brandPage: brandPage(brand, model, country),
    searchQuery,
    fromModel,
    brands,
    country,
  };
}

// ---- The shell: the address, the page's own data files, the drawing. ----

export const TEXT = {
  en: {
    title: "Find a manual",
    intro: "Type the manufacturer and the model as printed on the device.",
    manufacturer: "Manufacturer",
    model: "Model",
    find: "Find",
    loading: "Loading…",
    foundHeading: "Found for this model",
    foundForModel: (model) => `For model “${model}”`,
    defaultTitle: "Manual",
    keep: "Share it to ManuSafe from your browser, or copy its address and use Paste a link in the app.",
    support: (brand) => `Open ${brand} support page`,
    tryPage: (brand, model) => `Try ${possessive(brand)} page for “${model}”`,
    makerSite: (brand) => `${possessive(brand)} site`,
    makerPageFor: "Maker's page for:",
    otherCountry: "Another country",
    search: (brand, model) => `Search ${brand} for “${model}”`,
    finder: (brand) => `Open ${brand} manuals page`,
    notFound: "Not found yet",
    fromModel: (brand) => `Manufacturer: ${brand} (from the model)`,
    chooseBrand: "This model is listed under several brands. Choose the manufacturer",
    chooseBrandOne: "This model is listed under one brand. Choose it to set the manufacturer",
    vehicles: "Vehicles",
    unknownBrand: "We don't know this brand yet",
    webSearch: "Search the web for the manual",
    webSearchWords: "upute OR manual",
    webSearchNote: "Searches the web for the manual, in English and Croatian",
    askManual: "Ask for this manual",
    linkBroken: "This link doesn't work",
    requestNote: "Opens a form at Tally with the brand, the model and the reason filled in.",
    loadFailed: "The catalogue could not be loaded. Try again.",
    needsUpdate: "This page needs an update.",
    catalogue: (date, brands, models, links) => `Catalogue of ${date}: ${brands} brands, ${models} models, ${links} links.`,
    privacyLine:
      "This page reads the brand, the model and the language from its address. Your country comes from the link, or from your device's time zone and browser language, read in your browser and sent nowhere. It is hosted by GitHub, which sees your IP address as any website does.",
    privacy: "Privacy policy",
  },
  hr: {
    title: "Potraži upute",
    intro: "Upišite proizvođača i model kako piše na uređaju.",
    manufacturer: "Proizvođač",
    model: "Model",
    find: "Traži",
    loading: "Učitavanje…",
    foundHeading: "Pronađeno za ovaj model",
    foundForModel: (model) => `Za model „${model}“`,
    defaultTitle: "Upute",
    keep: "Podijelite ih iz preglednika u ManuSafe ili kopirajte njihovu adresu i u aplikaciji odaberite Zalijepi poveznicu.",
    support: (brand) => `Otvori stranicu podrške proizvođača ${brand}`,
    tryPage: (brand, model) => `Isprobaj stranicu proizvođača ${brand} za „${model}“`,
    makerSite: (brand) => `Web-stranica proizvođača ${brand}`,
    makerPageFor: "Stranica proizvođača za:",
    otherCountry: "Druga država",
    search: (brand, model) => `Pretraži „${model}“ na web-stranici ${brand}`,
    finder: (brand) => `Otvori stranicu s uputama proizvođača ${brand}`,
    notFound: "Još nije pronađeno",
    fromModel: (brand) => `Proizvođač: ${brand} (prema modelu)`,
    chooseBrand: "Ovaj je model naveden pod više robnih marki. Odaberite proizvođača",
    chooseBrandOne: "Ovaj je model naveden pod jednom robnom markom. Odaberite je kao proizvođača",
    vehicles: "Vozila",
    unknownBrand: "Ovu marku još ne poznajemo",
    webSearch: "Potraži upute na webu",
    webSearchWords: "upute OR manual",
    webSearchNote: "Pretražuje web za upute, na engleskom i hrvatskom",
    askManual: "Zatraži ove upute",
    linkBroken: "Ova poveznica ne radi",
    requestNote: "Otvara obrazac usluge Tally s već upisanim proizvođačem, modelom i razlogom.",
    loadFailed: "Katalog se nije mogao učitati. Pokušajte ponovno.",
    needsUpdate: "Ova stranica treba ažuriranje.",
    catalogue: (date, brands, models, links) =>
      `Katalog: ${date} · marke: ${brands} · modeli: ${models} · poveznice: ${links}.`,
    privacyLine:
      "Ova stranica iz svoje adrese čita proizvođača, model i jezik. Vašu državu uzima iz poveznice ili iz vremenske zone uređaja i jezika preglednika; čita ih vaš preglednik i nikamo ih ne šalje. Hostira je GitHub, koji vidi vašu IP adresu kao i svaka web-stranica.",
    privacy: "Pravila privatnosti",
  },
};

const possessive = (name) => (name.endsWith("s") ? `${name}'` : `${name}'s`);

/** An element with text set as text, never as markup. */
function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

/** A link to [url] when it is a plain web address, else `null` (decision 6). */
function link(url, text, className, newTab) {
  const parsed = webAddress(url);
  if (!parsed) return null;
  const anchor = element("a", className, text);
  anchor.href = parsed.href;
  anchor.rel = "noopener noreferrer";
  if (newTab) anchor.target = "_blank";
  return anchor;
}

function append(parent, ...children) {
  for (const child of children) if (child) parent.append(child);
  return parent;
}

async function fetchJson(path) {
  const response = await fetch(path, { credentials: "omit", cache: "no-cache" });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

/** The brand and model form. The script submits it, so the country stays in the fragment. */
export function drawForm(content, t, brand, model, langParam, country) {
  const form = element("form");
  const inputs = [];
  append(content, element("p", null, t.intro));
  for (const [name, label, value] of [
    ["brand", t.manufacturer, brand],
    ["model", t.model, model],
  ]) {
    const field = element("label", "field", label);
    const input = element("input");
    input.name = name;
    input.value = value;
    input.autocomplete = "off";
    inputs.push(input);
    field.append(input);
    form.append(field);
  }
  if (langParam === "hr" || langParam === "en") {
    const hidden = element("input");
    hidden.type = "hidden";
    hidden.name = "lang";
    hidden.value = langParam;
    inputs.push(hidden);
    form.append(hidden);
  }
  const button = element("button", "action primary", t.find);
  button.type = "submit";
  form.append(button);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const params = new URLSearchParams(inputs.map((input) => [input.name, input.value]));
    window.location.assign(ownAddress(params, country));
  });
  content.append(form);
}

/** One link per brand a model is listed under: it asks the same question again with that maker. */
export function drawBrandChoices(content, t, model, langParam, brands, kind, country) {
  append(content, element("p", null, brands.length === 1 ? t.chooseBrandOne : t.chooseBrand));
  const list = element("ul", "files");
  for (const choice of brands) {
    const params = new URLSearchParams({ brand: choice.name, model: ktTrim(model), brandId: choice.id });
    if (langParam === "hr" || langParam === "en") params.set("lang", langParam);
    if (kind) params.set("kind", kind);
    const anchor = element("a", "action", choice.name);
    anchor.href = ownAddress(params, country);
    const item = append(element("li"), anchor);
    if (choice.vehicle) append(item, element("p", "meta", t.vehicles));
    list.append(item);
  }
  content.append(list);
}

/** The maker's own site, beside a try link: its finder page, else its search page, else the tried origin. */
function makerSite(brandEntry, model, country, tried) {
  const only = (kind) => brandPage({ [kind]: brandEntry[kind], [`${kind}s`]: brandEntry[`${kind}s`] }, model, country)?.url;
  const origin = webAddress(tried)?.origin;
  return only("finderPage") ?? only("searchPage") ?? (origin ? `${origin}/` : null);
}

/**
 * The brand's page links, under the country line and select for a brand with country pages. A choice
 * goes into the address's `#country=` without a reload; "another country" is `ZZ`, no brand's mark. A
 * model without a row gets its by-model link as a try, with the maker's site beside it.
 */
export function drawMakerPage(content, t, lang, brandEntry, answer, model) {
  if (!brandEntry) return;
  const links = element("div");
  const draw = (country) => {
    links.replaceChildren();
    const page = brandPage(brandEntry, model, country);
    if (!page) return;
    const name = answer.brandName;
    const typed = ktTrim(model);
    const tried = page.kind === "support" && !answer.rowModel;
    let text = t.finder(name);
    if (tried) text = t.tryPage(name, typed);
    else if (page.kind === "support") text = t.support(name);
    else if (page.kind === "search") text = t.search(name, typed);
    append(links, link(page.url, text, "action", false));
    const home = tried ? makerSite(brandEntry, model, country, page.url) : null;
    if (home) append(links, link(home, t.makerSite(name), "action quiet", false));
  };
  const countries = brandCountries(brandEntry);
  if (countries.length > 0) {
    const names = displayNamer(lang, "region");
    const label = element("label", "country", `${t.makerPageFor} `);
    const select = element("select");
    for (const code of [...countries, OTHER_COUNTRY]) {
      const option = element("option", null, code === OTHER_COUNTRY ? t.otherCountry : names(code));
      option.value = code;
      select.append(option);
    }
    select.value = countries.includes(answer.country) ? answer.country : OTHER_COUNTRY;
    select.addEventListener("change", () => {
      window.history.replaceState(null, "", `${window.location.search}#country=${select.value}`);
      draw(select.value);
    });
    label.append(select);
    content.append(label);
  }
  draw(answer.country);
  content.append(links);
}

function drawAnswer(content, t, lang, brand, model, answer, langParam, { kind, country }, brandEntry) {
  const names = displayNamer(lang, "language");
  if (answer.fromModel) append(content, element("p", "meta", t.fromModel(answer.brandName)));
  if (answer.brands.length >= 1) drawBrandChoices(content, t, model, langParam, answer.brands, kind, country);
  if (answer.files.length > 0) {
    append(content, element("h2", null, t.foundHeading));
    if (answer.rowModel) append(content, element("p", "meta", t.foundForModel(answer.rowModel)));
    const list = element("ul", "files");
    for (const file of answer.files) {
      const anchor = link(file.url, file.title ?? t.defaultTitle, "action", false);
      if (!anchor) continue;
      const item = element("li");
      const line = [file.languages.map(names).join(", "), displayHost(file.url)].filter(Boolean).join(" · ");
      append(item, anchor, element("p", "meta", line));
      const broken = requestAddress(REQUEST_FORM, { brand, model, reason: "broken", url: file.url });
      if (broken) append(item, link(broken, t.linkBroken, "action quiet", true));
      list.append(item);
    }
    append(content, list, element("p", "note", t.keep));
  }
  drawMakerPage(content, t, lang, brandEntry, answer, model);
  if (answer.files.length === 0 && answer.brands.length === 0) {
    append(content, element("p", "status", answer.brandId || isBlank(brand) ? t.notFound : t.unknownBrand));
  }
  if (answer.searchQuery) {
    append(content, link(webSearchUrl(answer.searchQuery), t.webSearch, "action", false), element("p", "meta", t.webSearchNote));
  }
  const missing = answer.files.length === 0 ? requestAddress(REQUEST_FORM, { brand, model, reason: "missing" }) : null;
  if (missing) append(content, link(missing, t.askManual, "action", true));
  if (REQUEST_FORM && (missing || answer.files.length > 0)) append(content, element("p", "meta", t.requestNote));
}

function displayNamer(lang, type) {
  let names = null;
  try {
    names = new Intl.DisplayNames([lang], { type });
  } catch {
    names = null;
  }
  return (code) => {
    try {
      return names?.of(code) ?? code;
    } catch {
      return code;
    }
  };
}

function drawFooter(t, lang, version) {
  const line = document.getElementById("catalogue-line");
  if (version && line) {
    const day = /^\d{4}-\d{2}-\d{2}$/.test(String(version.date)) ? new Date(`${version.date}T00:00:00Z`) : null;
    const date = day
      ? new Intl.DateTimeFormat(lang, { dateStyle: "long", timeZone: "UTC" }).format(day)
      : String(version.date ?? "");
    const count = (n) => new Intl.NumberFormat(lang).format(Number(n) || 0);
    line.textContent = t.catalogue(date, count(version.brands), count(version.models), count(version.links));
  }
  const privacyLine = document.getElementById("privacy-line");
  if (privacyLine) privacyLine.textContent = t.privacyLine;
  const privacy = document.getElementById("privacy-link");
  if (privacy) privacy.textContent = t.privacy;
}

async function main() {
  const params = new URLSearchParams(window.location.search);
  const langParam = params.get("lang");
  const lang = pageLanguage(langParam, navigator.language);
  const t = TEXT[lang];
  document.documentElement.lang = lang;
  document.title = `${t.title} · ManuSafe`;
  document.getElementById("title").textContent = t.title;
  const content = document.getElementById("content");
  content.replaceChildren();
  const brand = params.get("brand") ?? "";
  const model = params.get("model") ?? "";
  const options = { ...addressOptions(params), country: fragmentCountry(window.location.hash) };
  const versionLoad = fetchJson("data/version.json").catch(() => null);
  if (isBlank(model)) {
    drawForm(content, t, brand, model, langParam, options.country);
    drawFooter(t, lang, await versionLoad);
    return;
  }
  // A blank maker is asked as it is: the model may name the brand (Q-350).
  if (!isBlank(brand)) append(content, element("p", "asked", `${t.manufacturer}: ${ktTrim(brand)}`));
  append(content, element("p", "asked", `${t.model}: ${ktTrim(model)}`));
  const status = element("p", "status", t.loading);
  content.append(status);
  try {
    const catalogue = await fetchJson("data/catalogue.json");
    if (!catalogue) throw new Error("no catalogue");
    if (catalogue.formatVersion !== 1) {
      status.textContent = t.needsUpdate;
    } else {
      let keys = null;
      const loadCountry = async () => {
        const table = await fetchJson("zones.json").catch(() => null);
        return visitorCountry(Intl.DateTimeFormat().resolvedOptions().timeZone, navigator.languages, table, isWindows(navigator));
      };
      const answer = await lookup(
        catalogue,
        (id) => fetchJson(`data/models/${encodeURIComponent(id)}.json`),
        brand,
        model,
        lang,
        async () => (keys ??= (await fetchJson("data/keys.json")) ?? {}),
        { ...options, loadCountry },
      );
      status.remove();
      const brandEntry = (catalogue.brands ?? []).find((candidate) => candidate.id === answer.brandId);
      drawAnswer(content, t, lang, brand, model, answer, langParam, options, brandEntry);
    }
  } catch {
    status.textContent = t.loadFailed;
  }
  drawFooter(t, lang, await versionLoad);
}

if (typeof document !== "undefined") {
  main().catch(() => {
    const content = document.getElementById("content");
    if (content) content.textContent = TEXT.en.loadFailed;
  });
}
