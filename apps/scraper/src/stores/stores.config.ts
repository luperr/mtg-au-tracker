/**
 * Single source of truth for store registration.
 *
 * ## Adding a new Shopify store — checklist
 *
 * 1. Add an entry to STORE_REGISTRY below, with a `shopify: { collectionHandle }` block.
 * 2. Add to package.json for manual testing (e.g. "scrape:newstore": "tsx src/stores/run-store.ts new_store").
 * 3. Run seed:  docker compose run --rm scraper pnpm --filter @mtg-au/scraper seed
 * 4. Test run: docker compose run --rm scraper pnpm --filter @mtg-au/scraper scrape:stores
 *
 * No scraper code changes are needed for Shopify stores. seedStores() (seed.ts)
 * and the web app's shipping fallback both derive from this file, so a store
 * exists in exactly one place — no more synchronized edits across three files.
 */

// The subset of fields ShopifyScraper actually needs to scrape a store.
// Kept separate from StoreConfig so scraper code and tests can construct
// one without also supplying registration-only fields (name, logoUrl, etc).
export interface ShopifyStoreConfig {
  id: string;               // matches stores.id in DB (e.g. "good_games")
  baseUrl: string;          // e.g. "https://tcg.goodgames.com.au"
  // Shopify collection slug (e.g. "mtg-singles-all-products"). null when the
  // store sells nothing but MTG singles and has no collection naming them —
  // Shopify's virtual "all" collection isn't exposed to the Storefront API. The
  // whole in-stock catalogue is then walked with no product-type filter.
  collectionHandle?: string | null;
  /** Explicit, ordered collection scope. Mutually exclusive with collectionHandle. */
  collectionHandles?: readonly string[];
  /** Exact allowlist for mixed collections and large catalogue fallback. */
  productTypes?: readonly string[];
  /** Reject ambiguous printing/finish assignments for newly onboarded stores. */
  strictMatching?: true;
  // Per-store product-title dialect. Omit for the default parser (SKU first,
  // then the title conventions in title-parsers/standard.ts). Each value maps to
  // one file in title-parsers/, which documents the shape it reads.
  //   "all-in-title"       name + collector# + set + foil + condition all in the
  //                        title, single "Default Title" variant (Raptor Games).
  //                        e.g. "Zenos yae Galvus (Borderless) 384 Rare FINAL FANTASY Foil NM/M"
  //   "flag-prefix"        "[FOIL] Mountain (Chocobo Track Foil) #481 - LAND FIC - Commander: FINAL FANTASY"
  //   "set-slash-collector" "Haru-Onna PLST/SOK-132" — Scryfall set + collector after the name
  titleFormat?: "retailer-catalogue" | "all-in-title" | "flag-prefix" | "set-slash-collector" | "pipe-printing" | "bracket-code" | "variant-code" | "collector-set-title";
  // true: variants represent physical store locations (e.g. "Bendigo", "Geelong"),
  // not condition/foil. Collapse per-foil-type; condition implied NM; foil from SKU;
  // inStock = true if any location variant is available. (GUF-style stores.)
  locationVariants?: true;
  // true: the store's "Foil" tag is product-wide, not per-variant (it marks any
  // product with a foil variant), so finish comes from the variant options alone.
  ignoreFoilTags?: true;
}

// The subset of fields CrystalCommerceScraper needs. Same split as
// ShopifyStoreConfig: scraper code and tests can build one without the
// registration-only fields.
export interface CrystalCommerceStoreConfig {
  id: string;              // matches stores.id in DB (e.g. "games_cube")
  baseUrl: string;         // e.g. "https://www.thegamescube.com"
  categoryPrefix: string;  // category slug prefix for MTG singles (e.g. "magic_singles")
  // Safety stop on the per-category pagination loop. With the in-stock filter
  // applied, real categories run 1-3 pages; a much higher number means the
  // "next page" detection has broken and we're looping.
  maxPagesPerCategory: number;
}

export interface StoreConfig {
  id: string;
  name: string;
  baseUrl: string;
  scraperEnabled: boolean;
  logoUrl: string | null;
  // Flat-rate postage estimate in AUD; null = per-item/unknown (e.g. eBay, whose
  // shipping is per-seller and comes back on each store_prices row instead).
  flatShippingAud: number | null;
  // Present only for stores scraped via the generic Shopify scraper.
  shopify?: Omit<ShopifyStoreConfig, "id" | "baseUrl">;
  // Present only for stores scraped via the generic CrystalCommerce scraper.
  crystalCommerce?: Omit<CrystalCommerceStoreConfig, "id" | "baseUrl">;
}

export const STORE_REGISTRY: StoreConfig[] = [
  { id: "mtg_mate", name: "MTG Mate", baseUrl: "https://www.mtgmate.com.au", scraperEnabled: true, logoUrl: null, flatShippingAud: 6.50 },
  {
    id: "good_games", name: "Good Games", baseUrl: "https://tcg.goodgames.com.au", scraperEnabled: true, logoUrl: null,
    flatShippingAud: 6.50, shopify: { collectionHandle: "mtg-singles-all-products" },
  },
  {
    id: "gameology", name: "Gameology", baseUrl: "https://www.gameology.com.au", scraperEnabled: true, logoUrl: null,
    flatShippingAud: 10.00, shopify: { collectionHandle: "magic-the-gathering-singles" },
  },
  {
    id: "plenty_of_games", name: "Plenty of Games", baseUrl: "https://plentyofgames.com.au", scraperEnabled: true, logoUrl: null,
    flatShippingAud: 7.00, shopify: { collectionHandle: "mtg-singles-all-products" },
  },
  {
    id: "games_portal", name: "Games Portal", baseUrl: "https://gamesportal.com.au", scraperEnabled: true, logoUrl: null,
    flatShippingAud: 6.50, shopify: { collectionHandle: "magic-singles-instock" },
  },
  {
    id: "guf", name: "GUF", baseUrl: "https://guf.com.au", scraperEnabled: true, logoUrl: null,
    flatShippingAud: 6.50, shopify: { collectionHandle: "mtg-singles-instock-all-stores", locationVariants: true },
  },
  {
    id: "inn_games", name: "Inn Games", baseUrl: "https://inngames.com.au", scraperEnabled: true, logoUrl: null,
    flatShippingAud: 6.50, shopify: { collectionHandle: "mtg-singles-instock" },
  },
  {
    id: "irresistible_force", name: "Irresistible Force", baseUrl: "https://tcg.irresistibleforce.com.au", scraperEnabled: true,
    logoUrl: "https://tcg.irresistibleforce.com.au/cdn/shop/files/IF_TCG-01_50757609-f096-420c-869a-3521e3059de4.png?v=1755745472&width=180",
    flatShippingAud: 6.50, shopify: { collectionHandle: "magic-the-gathering-singles" },
  },
  {
    id: "legends_and_collectables", name: "Legends & Collectables", baseUrl: "https://legendsandcollectables.com", scraperEnabled: true,
    logoUrl: "https://www.legendsandcollectables.com/cdn/shop/files/Legends_and_collectables_logo_large.png?v=1651373462",
    flatShippingAud: 6.50, shopify: { collectionHandle: "mtg-singles-all-products" },
  },
  {
    id: "lots_moore", name: "Lots Moore", baseUrl: "https://online.lotsmoore.com.au", scraperEnabled: true, logoUrl: null,
    flatShippingAud: 6.50, shopify: { collectionHandle: "mtg-singles-instock" },
  },
  {
    id: "mana_market", name: "Mana Market", baseUrl: "https://manamarket.com.au", scraperEnabled: true, logoUrl: null,
    flatShippingAud: 6.50, shopify: { collectionHandle: "magic-the-gathering-singles" },
  },
  {
    id: "pro_gamers", name: "Pro Gamers", baseUrl: "https://progamers.com.au", scraperEnabled: true, logoUrl: null,
    flatShippingAud: 6.50, shopify: { collectionHandle: "mtg-singles-instock" },
  },
  {
    id: "rhystic_nostalgia", name: "Rhystic Nostalgia Gaming", baseUrl: "https://rhysticnostalgiagaming.com.au", scraperEnabled: true, logoUrl: null,
    flatShippingAud: 6.50, shopify: { collectionHandle: "mtg-singles-instock" },
  },
  {
    id: "tabernacle_games", name: "Tabernacle Games", baseUrl: "https://tcg.tabernaclegames.com.au", scraperEnabled: true, logoUrl: null,
    flatShippingAud: 6.50, shopify: { collectionHandle: "mtg-singles-instock" },
  },
  {
    id: "cardhouse", name: "Cardhouse", baseUrl: "https://www.cardhouse.com.au", scraperEnabled: true, logoUrl: null,
    flatShippingAud: 6.50, shopify: { collectionHandle: "mtg-singles" },
  },
  {
    id: "tcg_singles", name: "TCG Singles", baseUrl: "https://tcgsingles.com.au", scraperEnabled: true, logoUrl: null,
    flatShippingAud: 8.50, shopify: { collectionHandle: "mtg-singles-instock" },
  },
  {
    id: "chromatic_games", name: "Chromatic Games", baseUrl: "https://chromaticgamestcg.com.au", scraperEnabled: true, logoUrl: null,
    flatShippingAud: 6.50, shopify: { collectionHandle: "mtg-singles-in-stock" },
  },
  {
    id: "general_games", name: "General Games", baseUrl: "https://www.generalgames.com.au", scraperEnabled: true, logoUrl: null,
    flatShippingAud: 6.50, shopify: { collectionHandle: "mtg-singles" },
  },
  {
    id: "elemental_arcade", name: "Elemental Arcade", baseUrl: "https://elementalarcade.com.au", scraperEnabled: true, logoUrl: null,
    flatShippingAud: 6.50, shopify: { collectionHandle: "magic-the-gathering-tcg-singles" },
  },
  {
    id: "ronin_games", name: "Ronin Games", baseUrl: "https://roningames.com.au", scraperEnabled: true, logoUrl: null,
    flatShippingAud: 6.50, shopify: { collectionHandle: "mtg-singles-instock" },
  },
  {
    id: "from_the_deep", name: "From the Deep Games", baseUrl: "https://fromthedeepgames.com.au", scraperEnabled: true,
    logoUrl: "https://fromthedeepgames.com.au/cdn/shop/files/FROMTHE_DEEP_logo-01_-_Chris_Senior_2_large.png?v=1639066356",
    flatShippingAud: 6.50, shopify: { collectionHandle: "mtg-singles-instock" },
  },
  {
    id: "crit_hit", name: "Crit Hit", baseUrl: "https://www.crithit.com.au", scraperEnabled: true, logoUrl: null,
    flatShippingAud: 6.50, shopify: { collectionHandle: "magic-the-gathering-singles" },
  },
  {
    id: "hr_games", name: "HR Games", baseUrl: "https://hrgames.au", scraperEnabled: true, logoUrl: null,
    flatShippingAud: 6.50, shopify: { collectionHandle: "magic-the-gathering-singles" },
  },
  {
    id: "mega_games", name: "Mega Games", baseUrl: "https://www.megagames.com.au", scraperEnabled: true, logoUrl: null,
    flatShippingAud: 6.50, shopify: { collectionHandle: "mtg-singles" },
  },
  {
    id: "ozzie_collectables", name: "Ozzie Collectables", baseUrl: "https://www.ozziecollectables.com", scraperEnabled: true, logoUrl: null,
    flatShippingAud: 6.50, shopify: { collectionHandle: "mtg-singles" },
  },
  {
    id: "playmantis", name: "Playmantis", baseUrl: "https://playmantis.com.au", scraperEnabled: true, logoUrl: null,
    flatShippingAud: 6.50, shopify: { collectionHandle: "magic-the-gathering-singles" },
  },
  {
    id: "raptor_games", name: "Raptor Games", baseUrl: "https://raptorgames.com", scraperEnabled: true,
    logoUrl: "https://raptorgames.com/cdn/shop/files/TEAMRAPTOR.png?v=1738217064&width=600",
    flatShippingAud: 6.50, shopify: { collectionHandle: "magic-the-gathering-singles", titleFormat: "all-in-title" },
  },
  {
    id: "kastle_cards_and_games", name: "Kastle Cards & Games", baseUrl: "https://kastlecardsandgames.com", scraperEnabled: true,
    logoUrl: "https://kastlecardsandgames.com/cdn/shop/files/600259512_122106647535159492_7530305649160251594_n.jpg?height=200&v=1767776369",
    flatShippingAud: 6.50, shopify: { collectionHandle: "magic-the-gathering" },
  },
  {
    id: "shuffled", name: "Shuffled", baseUrl: "https://shuffled.com.au", scraperEnabled: true, logoUrl: null,
    flatShippingAud: 6.50, shopify: { collectionHandle: "mtg-singles-instock" },
  },
  {
    id: "the_card_hub_australia", name: "The Card Hub Australia", baseUrl: "https://thecardhubaustralia.com.au", scraperEnabled: true, logoUrl: null,
    flatShippingAud: 6.50, shopify: { collectionHandle: "mtg-singles" },
  },
  {
    id: "that_game_store", name: "That Game Store", baseUrl: "https://thatgamestore.com.au", scraperEnabled: true, logoUrl: null,
    flatShippingAud: 6.50, shopify: { collectionHandle: "mtg-singles-australia-instock" },
  },
  {
    id: "area52", name: "Area52", baseUrl: "https://singles.area52.com.au", scraperEnabled: true, logoUrl: null,
    flatShippingAud: 6.50, shopify: { collectionHandle: "mtg-singles-instock" },
  },
  {
    id: "shuffle_and_cut_games", name: "Shuffle and Cut Games", baseUrl: "https://shuffleandcutgames.com", scraperEnabled: true, logoUrl: null,
    flatShippingAud: 6.50, shopify: { collectionHandle: "mtg-singles" },
  },
  {
    id: "the_games_district", name: "The Games District", baseUrl: "https://thegamesdistrict.com", scraperEnabled: true, logoUrl: null,
    flatShippingAud: 7.0, shopify: { collectionHandle: "mtg-singles" },
  },
  {
    id: "the_hall_of_heroes", name: "The Hall Of Heroes", baseUrl: "https://thehallofheroes.com.au", scraperEnabled: true, logoUrl: null,
    flatShippingAud: 10.0, shopify: { collectionHandle: "mtg-singles-instock" },
  },
  {
    id: "cherry_collectables", name: "Cherry Collectables", baseUrl: "https://www.cherrycollectables.com.au/", scraperEnabled: true, logoUrl: null,
    flatShippingAud: 9.0, shopify: { collectionHandle: "magic-the-gathering-singles", titleFormat: "flag-prefix" },
  },
  {
    id: "awgaming", name: "Aether Wyvern Games", baseUrl: "https://awgames.com.au", scraperEnabled: true, logoUrl: null,
    flatShippingAud: 9.0, shopify: { collectionHandle: "mtg-singles-instock" },
  },
  {
    id: "spellroo_gaming", name: "Spellroo Gaming", baseUrl: "https://www.spellroogaming.com.au", scraperEnabled: true, logoUrl: null,
    flatShippingAud: 9.0, shopify: { collectionHandle: "magic-the-gathering-singles" },
  },
  {
    // Sells only MTG singles, filed in per-set collections with no umbrella one.
    id: "arcane_alfred", name: "Arcane Alfred", baseUrl: "https://www.arcanealfred.com.au", scraperEnabled: true, logoUrl: null,
    flatShippingAud: 5.85, shopify: { collectionHandle: null, titleFormat: "set-slash-collector", ignoreFoilTags: true },
  },
  {
    // A sweep is ~3,500 requests that visibly degrades their server (see the
    // CrystalCommerce section in CLAUDE.md). If 503s appear, lower CC_CONCURRENCY.
    id: "games_cube", name: "The Games Cube", baseUrl: "https://www.thegamescube.com", scraperEnabled: true, logoUrl: null,
    flatShippingAud: 6.50, crystalCommerce: { categoryPrefix: "magic_singles", maxPagesPerCategory: 25 },
  },
  {
    // Bespoke ASP.NET store — scraped by cardtastic.ts, registered in run-all.ts.
    id: "cardtastic", name: "Cardtastic", baseUrl: "https://www.cardtastic.com.au", scraperEnabled: true, logoUrl: null,
    flatShippingAud: 11.0,
  },
  { id: "mtg_singles_aus", name: "MTG Singles Australia", baseUrl: "https://www.mtgsinglesaustralia.com.au", scraperEnabled: false, logoUrl: null, flatShippingAud: null },
  { id: "dragons_beard", name: "The Dragon's Beard", baseUrl: "https://thedragonsbeard.com.au", scraperEnabled: true, logoUrl: null, flatShippingAud: 6.00, shopify: { collectionHandle: "mtg-singles" } },
  {
    // $3 is their "Singles - Standard" rate (shipping policy, Nov 2026).
    id: "dragons_lair", name: "Dragon's Lair", baseUrl: "https://dragonslair.au", scraperEnabled: true, logoUrl: null,
    flatShippingAud: 3.0, shopify: { collectionHandle: "mtg-singles-instock" },
  },
  {
    // No flat rate published — shipping is quoted at checkout (policy, Nov 2026).
    // $6 is an estimate until shipping rates are scraped.
    id: "archivum_custodio", name: "Archivum Custodio", baseUrl: "https://archivumcustodio.com", scraperEnabled: true, logoUrl: null,
    flatShippingAud: 6.0, shopify: { collectionHandle: "buy-singles" },
  },
  {
    id: "fabled_games", name: "Fabled Games", baseUrl: "https://fabledgames.store", scraperEnabled: true,
    logoUrl: null, flatShippingAud: null,
    shopify: { collectionHandle: "magic-the-gathering-singles", strictMatching: true, productTypes: ["MTG Single"] },
  },
  {
    id: "one_place_tcs", name: "One Place Trading Card Shop", baseUrl: "https://oneplacetcs.com.au", scraperEnabled: true,
    logoUrl: null, flatShippingAud: null,
    shopify: { collectionHandle: "magic-the-gathering-singles", strictMatching: true, productTypes: ["MTG Single"] },
  },
  {
    id: "moon_mtg", name: "Moon MTG", baseUrl: "https://moonmtg.com", scraperEnabled: true,
    logoUrl: null, flatShippingAud: null,
    shopify: { collectionHandle: "cards-in-stock", strictMatching: true, productTypes: [""], titleFormat: "variant-code" },
  },
  {
    id: "deck_forge", name: "Deck Forge", baseUrl: "https://deckforge.com.au", scraperEnabled: true,
    logoUrl: null, flatShippingAud: null,
    shopify: { collectionHandle: "magic-the-gathering-in-stock", strictMatching: true, productTypes: ["MTG Single"], titleFormat: "collector-set-title" },
  },
  {
    id: "games_arena_88", name: "88 Games Arena", baseUrl: "https://www.88gamesarena.com.au", scraperEnabled: true,
    logoUrl: null, flatShippingAud: 8,
    shopify: { collectionHandle: "mtg-singles-australia-88-games-arena", strictMatching: true, productTypes: ["Magic: The Gathering Singles"] },
  },
  {
    id: "heretics_haven", name: "Heretics Haven TCG", baseUrl: "https://tcg.hereticshaven.com.au", scraperEnabled: true,
    logoUrl: null, flatShippingAud: 10.2,
    shopify: { collectionHandle: "mtg-singles", strictMatching: true, productTypes: ["MTG Single"] },
  },
  {
    id: "adventurers_guild", name: "The Adventurers Guild", baseUrl: "https://www.theadventurersguild.com.au", scraperEnabled: false,
    logoUrl: "https://cdn.shopify.com/s/files/1/0735/5219/9959/files/Untitled_design_2_412cced0-c5b7-480c-bd10-347a848f3d23.webp?height=628&pad_color=ffffff&v=1704772100&width=1200", flatShippingAud: null,
    shopify: { collectionHandle: "mtg-singles-1", strictMatching: true, productTypes: ["Magic: The Gathering TCG"] },
  },
  {
    id: "good_games_adelaide", name: "Good Games Adelaide", baseUrl: "https://ggadelaide.com.au", scraperEnabled: false,
    logoUrl: null, flatShippingAud: null,
    shopify: { collectionHandle: "mtg-singles-instock", strictMatching: true, productTypes: ["Magic: The Gathering TCG"] },
  },
  {
    id: "good_games_morley", name: "Good Games Morley", baseUrl: "https://goodgamesmorley.com.au", scraperEnabled: false,
    logoUrl: null, flatShippingAud: null,
    shopify: { collectionHandle: null, strictMatching: true, productTypes: ["MTG Single", "Magic: The Gathering TCG"] },
  },
  {
    id: "rnr_hobbies", name: "R&R Hobbies", baseUrl: "https://www.rnrhobbies.com.au", scraperEnabled: true,
    logoUrl: null, flatShippingAud: 14.5,
    shopify: { collectionHandle: "mtg-singles", strictMatching: true, productTypes: ["MTG Singles"], titleFormat: "bracket-code" },
  },
  {
    id: "urban_empire", name: "Urban Empire Collectables", baseUrl: "https://urbanempirecollectables.com", scraperEnabled: false,
    logoUrl: null, flatShippingAud: null,
    shopify: { collectionHandle: "magic-the-gathering-singles", strictMatching: true, productTypes: ["Singles"], titleFormat: "collector-set-title" },
  },
  {
    id: "hoko_collectables", name: "HOKO Collectables", baseUrl: "https://www.hokocollectables.com", scraperEnabled: false,
    logoUrl: null, flatShippingAud: 3,
    shopify: { collectionHandle: "mtg-singles", strictMatching: true, productTypes: ["MTG Single", "Magic: The Gathering Single", "Trading Card Single"], titleFormat: "collector-set-title" },
  },
  {
    id: "hololuck", name: "Hololuck", baseUrl: "https://hololuck.com.au", scraperEnabled: false,
    logoUrl: null, flatShippingAud: 10,
    shopify: { collectionHandle: "mtg-singles", strictMatching: true, productTypes: ["Singles"] },
  },
  {
    id: "eternal_magic", name: "Eternal Magic", baseUrl: "https://eternalmagic.cc", scraperEnabled: true,
    logoUrl: "https://eternalmagic.cc/cdn/shop/files/EM_logo-long_0efec138-fab7-44ec-bc7e-5ff8fcb01efe_1396x630.png?v=1758034765", flatShippingAud: null,
    shopify: { collectionHandle: "mtg-singles-instock", strictMatching: true, productTypes: ["MTG Single"] },
  },
  {
    id: "holo_collectables", name: "Holo Collectables", baseUrl: "https://holocollectables.com.au", scraperEnabled: false,
    logoUrl: null, flatShippingAud: null,
    shopify: { collectionHandle: "mtg", strictMatching: true },
  },
  {
    id: "mighty_cool_games", name: "Mighty Cool Games", baseUrl: "https://mightycoolgames.com.au", scraperEnabled: false,
    logoUrl: null, flatShippingAud: null,
    shopify: { collectionHandle: "mtg-singles-available", strictMatching: true, productTypes: ["MTG Single"] },
  },
  {
    id: "jenes_mtg", name: "Jene's MTG", baseUrl: "https://jenesmtg.com.au", scraperEnabled: true,
    logoUrl: null, flatShippingAud: null,
    shopify: { collectionHandle: null, strictMatching: true, titleFormat: "pipe-printing" },
  },
  {
    id: "luna_cards", name: "Luna Cards", baseUrl: "https://www.lunacards.com.au", scraperEnabled: true,
    logoUrl: "https://www.lunacards.com.au/cdn/shop/files/Google_Account_DP.png?v=1725519178", flatShippingAud: null,
    shopify: { collectionHandle: null, strictMatching: true, productTypes: ["MTG Single"] },
  },
  {
    id: "good_games_modbury", name: "Good Games Modbury", baseUrl: "https://ggmodbury.com.au", scraperEnabled: true,
    logoUrl: null, flatShippingAud: null,
    shopify: { collectionHandle: "mtg-in-stock", strictMatching: true, titleFormat: "retailer-catalogue", productTypes: ["Magic: The Gathering TCG"] },
  },
  {
    id: "manacat", name: "ManaCat", baseUrl: "https://manacat.com.au", scraperEnabled: true,
    logoUrl: null, flatShippingAud: null,
    shopify: { collectionHandle: "mtg-singles", strictMatching: true, titleFormat: "retailer-catalogue", productTypes: ["MTG Single"] },
  },
  {
    id: "games_shed", name: "Games Shed", baseUrl: "https://gamesshed.com.au", scraperEnabled: true,
    logoUrl: null, flatShippingAud: null,
    shopify: { collectionHandle: "magic-the-gathering-singles", strictMatching: true, titleFormat: "retailer-catalogue", productTypes: ["Magic: The Gathering Singles"] },
  },
  {
    id: "mayhem_collectables", name: "Mayhem Collectables", baseUrl: "https://www.mayhemcollectables.com.au", scraperEnabled: true,
    logoUrl: null, flatShippingAud: null,
    shopify: { collectionHandle: "mtg-singles", strictMatching: true, titleFormat: "retailer-catalogue" },
  },
  {
    id: "card_armada", name: "Card Armada", baseUrl: "https://thecardarmada.com.au", scraperEnabled: true,
    logoUrl: null, flatShippingAud: null,
    shopify: { collectionHandle: "mtg-singles", strictMatching: true, titleFormat: "retailer-catalogue", productTypes: ["MTG Singles"] },
  },
  {
    id: "frenly_bricks", name: "Frenly Bricks", baseUrl: "https://frenlybricks.store", scraperEnabled: true,
    logoUrl: null, flatShippingAud: null,
    shopify: { collectionHandle: "magic-the-gathering-singles", strictMatching: true, titleFormat: "retailer-catalogue", productTypes: ["Trading Cards"] },
  },
  {
    id: "turtle_tcg", name: "Turtle TCG", baseUrl: "https://turtletcg.com.au", scraperEnabled: true,
    logoUrl: null, flatShippingAud: null,
    shopify: { collectionHandle: "all-magic-singles", strictMatching: true, titleFormat: "retailer-catalogue", productTypes: ["Magic: The Gathering TCG"] },
  },
  {
    id: "cardbot", name: "CardBot", baseUrl: "https://cardbot.com.au", scraperEnabled: true,
    logoUrl: null, flatShippingAud: null,
    shopify: { collectionHandle: "magic-the-gathering", strictMatching: true, titleFormat: "retailer-catalogue", productTypes: ["Magic: The Gathering TCG", "MTG Single", "MTG Singles"] },
  },
  {
    id: "mint_collectables", name: "Mint Collectables", baseUrl: "https://mintcollectables.com.au", scraperEnabled: true,
    logoUrl: null, flatShippingAud: null,
    shopify: { collectionHandle: "magic-the-gathering-singles", strictMatching: true, productTypes: ["Magic: The Gathering TCG"], titleFormat: "retailer-catalogue" },
  },
  {
    id: "wonderland_games", name: "Wonderland Games", baseUrl: "https://www.wonderlandgames.com.au", scraperEnabled: true,
    logoUrl: null, flatShippingAud: null,
    shopify: { collectionHandle: "mtg-singles-binderpos", strictMatching: true, productTypes: ["Magic: The Gathering TCG"], titleFormat: "retailer-catalogue" },
  },
  {
    id: "duellers_den", name: "Duellers Den", baseUrl: "https://duellersden.com.au", scraperEnabled: true,
    logoUrl: null, flatShippingAud: null,
    shopify: { collectionHandle: "magic-the-gathering-singles-gl", strictMatching: true, productTypes: ["Magic: The Gathering TCG"], titleFormat: "retailer-catalogue" },
  },
  {
    id: "turn_order_games", name: "Turn Order Games", baseUrl: "https://www.turnordergames.com.au", scraperEnabled: true,
    logoUrl: null, flatShippingAud: null,
    shopify: { collectionHandle: "magic-the-gathering", strictMatching: true, productTypes: ["Magic: The Gathering TCG"], titleFormat: "retailer-catalogue" },
  },
  {
    id: "kc_collectibles", name: "KC Collectibles", baseUrl: "https://kccollectibles.com.au", scraperEnabled: true,
    logoUrl: null, flatShippingAud: null,
    shopify: { collectionHandle: "magic-the-gathering-singles", strictMatching: true, productTypes: ["Magic: The Gathering TCG"], titleFormat: "retailer-catalogue" },
  },
  {
    id: "cardboard_vault", name: "Cardboard Vault", baseUrl: "https://cardboardvault.au", scraperEnabled: true,
    logoUrl: null, flatShippingAud: null,
    shopify: { collectionHandle: "magic-the-gathering-singles-1", strictMatching: true, productTypes: ["Magic: The Gathering TCG"], titleFormat: "retailer-catalogue" },
  },
  {
    id: "horizon_trading_cards", name: "Horizon Trading Cards", baseUrl: "https://horizontradingcards.com", scraperEnabled: true,
    logoUrl: null, flatShippingAud: null,
    shopify: { collectionHandle: "mtg-singles", strictMatching: true, productTypes: ["Magic: The Gathering TCG"], titleFormat: "retailer-catalogue" },
  },
  {
    id: "good_games_greensborough", name: "Good Games Greensborough", baseUrl: "https://gggreensborough.com.au", scraperEnabled: true,
    logoUrl: null, flatShippingAud: null,
    shopify: { collectionHandle: "mtg", strictMatching: true, productTypes: ["Magic: The Gathering TCG"], titleFormat: "retailer-catalogue" },
  },
  {
    id: "zen_collective", name: "Zen Collective", baseUrl: "https://zencollectiveshop.co", scraperEnabled: true,
    logoUrl: null, flatShippingAud: null,
    shopify: { collectionHandle: "mtg-lorwyn-eclipsed", strictMatching: true, productTypes: ["Magic: The Gathering TCG"], titleFormat: "retailer-catalogue" },
  },
  {
    id: "wargaming_agency", name: "Wargaming Agency", baseUrl: "https://wargamingagency.com", scraperEnabled: true,
    logoUrl: null, flatShippingAud: null,
    shopify: { collectionHandle: "magic-the-gathering-singles", strictMatching: true, productTypes: ["Magic: The Gathering TCG"], titleFormat: "retailer-catalogue" },
  },
  {
    id: "the_collectorsmith", name: "The CollectorSmith", baseUrl: "https://www.thecollectorsmith.com.au", scraperEnabled: true,
    logoUrl: null, flatShippingAud: null,
    shopify: { collectionHandle: "mtg-singles-gl", strictMatching: true, productTypes: ["Magic: The Gathering TCG"], titleFormat: "retailer-catalogue" },
  },
  {
    id: "heroes_quarters", name: "Heroes Quarters", baseUrl: "https://heroesquarters.com.au", scraperEnabled: true,
    logoUrl: null, flatShippingAud: null,
    shopify: { collectionHandle: "magic-singles", strictMatching: true, productTypes: ["Single"], titleFormat: "retailer-catalogue" },
  },
  {
    id: "omega_games", name: "Omega Games Busselton", baseUrl: "https://omegagames.com.au", scraperEnabled: false,
    logoUrl: null, flatShippingAud: null,
    shopify: { collectionHandle: "tcg-singles", strictMatching: true },
  },
  { id: "the_vault", name: "The Vault", baseUrl: "https://the-vault.com.au", scraperEnabled: false, logoUrl: null, flatShippingAud: null },
  { id: "ebay_au", name: "eBay AU", baseUrl: "https://www.ebay.com.au", scraperEnabled: true, logoUrl: null, flatShippingAud: null },
];

/**
 * Registry entries that are scraped via the generic Shopify scraper.
 *
 * Disabled stores are excluded here, not just in the caller. runAllStores() re-reads
 * the gate from stores.scraper_enabled, but run-store.ts goes straight to SCRAPERS —
 * so leaving a disabled store in this list means `scrape:gamescube` happily scrapes a
 * store marked disabled pending its owner's permission.
 */
export function shopifyStores(): ShopifyStoreConfig[] {
  return STORE_REGISTRY.filter(
    (s): s is StoreConfig & { shopify: NonNullable<StoreConfig["shopify"]> } =>
      s.scraperEnabled && s.shopify !== undefined
  ).map((s) => ({ id: s.id, baseUrl: s.baseUrl, ...s.shopify }));
}

/** Registry entries that are scraped via the generic CrystalCommerce scraper. Disabled stores excluded — see shopifyStores(). */
export function crystalCommerceStores(): CrystalCommerceStoreConfig[] {
  return STORE_REGISTRY.filter(
    (s): s is StoreConfig & { crystalCommerce: NonNullable<StoreConfig["crystalCommerce"]> } =>
      s.scraperEnabled && s.crystalCommerce !== undefined
  ).map((s) => ({ id: s.id, baseUrl: s.baseUrl, ...s.crystalCommerce }));
}
