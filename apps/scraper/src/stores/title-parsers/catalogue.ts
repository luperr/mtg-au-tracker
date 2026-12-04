import { extractTreatment, stripVariant } from "@mtg-au/shared";
import type { DialectTitleResult, ShopifyProduct, ShopifyVariant } from "../shopify-types.js";
import type { ShopifyStoreConfig } from "../stores.config.js";

export function parseCatalogueTitle(product: ShopifyProduct, format: ShopifyStoreConfig["titleFormat"]): DialectTitleResult | null {
  const title = product.title.trim();
  if (format === "retailer-catalogue") {
    if (/\b(?:LP|MP|HP|Damaged)\b/i.test(title)) return null;
    let name: string | undefined, code: string | undefined, number: string | undefined, set: string | undefined;
    const heroes = /^(.+?)\s+[MRUC]\s+(.+?)\s+(\d+[a-z]?)\s+(?:Foil\s+)?NM$/i.exec(title);
    const heroesCode = /^(.+?)\s+(\d+[a-z]?)\s+[MRUC]\s+([a-z0-9]{2,6})\s*-\s*(?:Foil\s+)?NM$/i.exec(title);
    const mana = /^(?:\[Foil\]\s*)?(.+?)\s+\(([a-z0-9]+)\s+#([a-z0-9]+)\)$/i.exec(title);
    const bracket = /^(.+?)\s+\[([a-z0-9]+)\s*-\s*([a-z0-9]+)\]$/i.exec(title);
    const numbered = /^(.+?)\s+((?:[a-z0-9]+-)?\d+[a-z]?)(?:\/\d+)?\s+\((.+?)\)\s*(?:-\s*(.+))?$/i.exec(title);
    const pipe = /^(.+?)\s+(\d+[a-z]?)\s+(?:Mythic(?: Rare)?|Rare|Uncommon|Common|Land)\s*\|\s*(.+)$/i.exec(title);
    const setOnly = /^(.+?)\s+\[([^\]]+)\]$/.exec(title);
    const training = /^MTG\s*-\s*(.+?)\s+(\d+)\/\d+\s*-\s*(.+?)\s+(?:Mythic|Rare|Uncommon|Common)\s+English(?:\s+(?:NM|LP|MP))?$/i.exec(title);
    const rarityCode = /^Magic The Gathering(?: Marvel| Avatar)?\s*-\s*(.+?)\s+[MRUC]\s+(\d+)\s+([a-z]{2,6})\*?(?:\s+.*)?$/i.exec(title);
    const codeLast = /^Magic The Gathering\s*-\s*(.+?)\s+[MRUC]\s+(\d+)\s+Non[ -]?Foil\s+([a-z]{2,6})$/i.exec(title);
    const commander = /^MTG\s+(.+?)\s+(Commander:\s+.+?)\s+#(\d+)\s+.*$/i.exec(title);
    const hashSet = /^MTG\s*-\s*(.+?)\s+#(\d+)\s+(.+?)\s+NM$/i.exec(title);
    const coded = /^(?:Wizards of the Coast\s+)?MTG\s+(.+?)\s+(?:Legendary Land\s+)?(?:Foil\s+)?(?:Mythic|Rare|Uncommon|Common)\s+([a-z0-9]{2,6})\s+(\d+)\s+English$/i.exec(title);
    if (heroes) [,name,set,number] = heroes;
    else if (heroesCode) [,name,number,code] = heroesCode;
    else if (mana) [,name,code,number] = mana;
    else if (bracket) [,name,code,number] = bracket;
    else if (numbered) [,name,number,set] = numbered;
    else if (pipe) [,name,number,set] = pipe;
    else if (training) [,name,number,set] = training;
    else if (coded) [,name,code,number] = coded;
    else if (rarityCode) [,name,number,code] = rarityCode;
    else if (codeLast) [,name,number,code] = codeLast;
    else if (commander) [,name,set,number] = commander;
    else if (hashSet) [,name,number,set] = hashSet;
    else if (setOnly) [,name,set] = setOnly;
    const promoPack = set ? /^Promo Pack:\s*(.+)$/i.exec(set) : null;
    if (promoPack && number && /^\d+$/.test(number)) {
      set = `${promoPack[1]} Promos`;
      number += "p";
    }
    if (name && number && /^\d+$/.test(number)) {
      const duplicate = new RegExp("\\s+0*" + Number(number) + "$");
      name = name.replace(duplicate, "");
    }
    if (!name || (!code && !set)) return null;
    const finish = /non[ -]?foil/i.test(title) ? "nonfoil" : /etched/i.test(title) ? "etched" : /foil/i.test(title) ? "foil" : null;
    return { cardName: stripVariant(name.replace(/\s*\(\d+\)/g, "").replace(/\s*- Full Art$/i, "").replace(/\s*\(Surgefoil\)/i, "")),
      setCode: code?.toLowerCase() ?? null, setName: set ?? null,
      collectorNumber: number?.replace(/^0+(?=\d)/, "") ?? null,
      titleFoil: finish === null ? null : finish !== "nonfoil", titleFinish: finish,
      treatment: extractTreatment(title) ?? null };
  }
  if (format === "collector-set-title") {
    const foreign = /^(.+?)\s+\((?:JP|Japanese) Alternate Art\)\s+(.+?)\s+Magic(?:: The Gathering)?\s*(Foil)?\s*NM$/i.exec(title);
    if (foreign) return { cardName: foreign[1], setCode: null, setName: foreign[2],
      collectorNumber: null, titleFoil: Boolean(foreign[3]), titleFinish: foreign[3] ? "foil" : "nonfoil",
      treatment: "showcase" };
  }
  if (format === "collector-set-title") {
    const alternate = /^(.+?)\s+\(([^()]*)\)\s+-\s+(.+?)\s+\(([a-z0-9]{2,6})\)$/i.exec(title);
    if (alternate && !/^\d+[a-z]?$/i.test(alternate[2])) {
      const name = alternate[1].split(" - ").at(-1)!;
      const finish = /non[ -]?foil/i.test(alternate[2]) ? "nonfoil" : /etched/i.test(alternate[2]) ? "etched" : /foil/i.test(alternate[2]) ? "foil" : "nonfoil";
      return { cardName: stripVariant(name), setCode: alternate[4].toLowerCase(),
        setName: alternate[3], collectorNumber: null, titleFoil: finish !== "nonfoil",
        titleFinish: finish, treatment: extractTreatment(title) ?? null };
    }
  }
  if (format === "collector-set-title") {
    const named = /^(.+?)\s+\((borderless|showcase|extended art)(?: foil)?\)\s+(.+?)\s+Magic(?:: The Gathering)?\s*(Foil)?\s*(?:NM)?$/i.exec(title);
    if (named) {
      const foil = Boolean(named[4]) || /\(.*foil.*\)/i.test(title);
      return { cardName: stripVariant(named[1]), setCode: null, setName: named[3],
        collectorNumber: null, titleFoil: foil, titleFinish: foil ? "foil" : "nonfoil",
        treatment: extractTreatment(title) ?? null };
    }
  }
  let name: string | undefined;
  let set: string | undefined;
  let code: string | undefined;
  let number: string | undefined;
  let suffix = "";

  if (format === "pipe-printing") {
    const parts = title.split("|").map((part) => part.trim());
    if (parts.length < 3) return null;
    [name, set, number] = parts;
    suffix = parts.slice(3).join(" ");
  } else if (format === "bracket-code") {
    const match = /^MTG\s+(.+?)\s+\[([a-z0-9]{2,6})\s+(\d+[a-z]?)\]\s*(.*)$/i.exec(title);
    if (match) [, name, code, number, suffix] = match;
  } else if (format === "variant-code") {
    const match = /^([a-z0-9]{2,6})\s+(\d+[a-z]?)\s*(.*)$/i.exec(product.variants[0]?.title ?? "");
    if (match && product.variants.length === 1) {
      name = title;
      [, code, number, suffix] = match;
    }
  } else if (format === "collector-set-title") {
    const bracket = /^(.+?)\s+\((\d+[a-z]?)\)\s+\(([^()]+)\)$/i.exec(title);
    const dash = /^(.+?)\s+\((\d+[a-z]?)\)(.*?)\s+-\s+(.+?)\s+\(([a-z0-9]{2,6})\)$/i.exec(title);
    const game = /^(.+?)\s+(\d+[a-z]?)\s+(?:(?:mythic(?: rare)?|rare|uncommon|common)\s+)?(.+?)\s+Magic: The Gathering\s+NM$/i.exec(title);
    if (bracket) [, name, number, set] = bracket;
    else if (dash) [, name, number, suffix, set, code] = dash;
    else if (game) [, name, number, set] = game;
  }
  if (!name || !number || (!set && !code)) return null;

  const titleFinish = /\bnon[ -]?foil\b/i.test(suffix) ? "nonfoil"
    : /\betched\b/i.test(suffix) ? "etched"
    : /\bfoil\b/i.test(suffix) ? "foil" : null;
  return {
    cardName: stripVariant(name),
    setCode: code?.toLowerCase() ?? null,
    setName: set ?? null,
    collectorNumber: number.replace(/^0+(?=\d)/, ""),
    titleFoil: titleFinish === null ? null : titleFinish !== "nonfoil",
    titleFinish,
    treatment: extractTreatment(title) ?? null,
  };
}

/** Resolve the printing language from variant metadata, SKU, or title. */
export function variantLanguage(product: ShopifyProduct, variant: ShopifyVariant): string {
  const axis = product.options.findIndex(({ name }) => /^language$/i.test(name));
  const language = [variant.option1, variant.option2, variant.option3][axis];
  const skuLocale = /-(\w{2,3})-(?:NO|NF|FO|F|FOIL|ETCHED)-\d+$/i.exec(variant.sku ?? "")?.[1]
    ?? /^MTG-([A-Z]{2})-[A-Z0-9]{2,6}-\d/i.exec(variant.sku ?? "")?.[1];
  const names: Record<string, string> = { english: "en", japanese: "ja", jp: "ja", german: "de", french: "fr",
    italian: "it", spanish: "es", portuguese: "pt", korean: "ko", russian: "ru", "simplified chinese": "zhs", "traditional chinese": "zht" };
  const value = language ?? skuLocale ?? (/\b(?:JP|Japanese)\b/i.test(product.title) ? "ja" : "en");
  return names[value.toLowerCase()] ?? value.toLowerCase();
}

export function isNonEnglishVariant(product: ShopifyProduct, variant: ShopifyVariant): boolean {
  return variantLanguage(product, variant) !== "en";
}
