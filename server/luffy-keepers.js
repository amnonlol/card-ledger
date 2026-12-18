// Which Luffy is "the one" for each product that has more than one Luffy card number (see
// collecting.js). Researched 2026-12-12 from the official product pages and packaging
// (en.onepiece-cardgame.com), comparing the Luffy on each pack, box or wrapper with the card arts,
// each pick checked by a second, independent look; and from the owner's collection.
//
// Rule used when the cover and the collection disagree: the collection wins when it clearly points
// to one card (a special version owned of exactly one Luffy number in the product, as for OP09 and
// OP11); otherwise the cover decides. `target_id` is the version to look for when none is owned:
// the cover art where that is not a chase card, else the alternate art or parallel.
//
// Keys are luffyProductOf keys: g<TCGplayer group id>, or t:<product named on promo cards>.
// Products not listed here fall back to the rules in luffyKeepers.

export const LUFFY_KEEPERS = {
  // ----- booster sets -----
  g3188: { number: 'OP01-003', target_id: 453506, why: "on the box: the leader's parallel art" },
  g17698: { number: 'OP02-062', target_id: 485814, why: 'on the box: its alternate art (Marineford)' },
  g22890: { number: 'OP03-070', target_id: 500009, why: "the set's own Luffy (the box shows Katakuri and Lucci)" },
  g23024: { number: 'OP04-014', target_id: 516740, why: 'on the box (Alabasta Luffy)' },
  g23213: { number: 'OP05-119', target_id: 530122, why: 'on the box: Gear 5, its alternate art' },
  g23387: { number: 'OP07-109', target_id: 545908, why: 'on the box: its parallel art (Egghead)' },
  g23589: {
    number: 'OP09-061',
    target_id: 596997,
    why: 'the one you keep: its parallel (the box shows OP09-119 in its manga art)',
  },
  g23766: { number: 'OP10-118', target_id: 617170, why: 'on the box: its parallel art (Gear 4)' },
  g24241: {
    number: 'OP11-040',
    target_id: 632404,
    why: 'the one you keep: its alternate art (the box shows OP11-118)',
  },
  g24303: { number: 'OP13-118', target_id: 657403, why: 'on the box: its parallel art' },
  g24537: { number: 'OP14-013', target_id: 666521, why: "the set's featured Luffy (the box shows Mihawk, Crocodile and Hancock)" },
  g24637: { number: 'OP15-119', target_id: 685481, why: 'on the box: its alternate art' },
  g24664: { number: 'OP16-015', target_id: 693419, why: 'on the box: its base art (Marineford)' },
  g24736: { number: 'OP17-079', target_id: 707124, why: 'on the box (Elbaph), in its super leader art' },
  g24833: { number: 'OP18-022', target_id: 732599, why: "the set's new Luffy leader (the box shows Saint Gunko)" },
  // ----- extra and premium boosters -----
  g23834: { number: 'EB02-010', target_id: 629101, why: "the set's headline leader (the box shows a sketch of young Luffy)" },
  g23496: { number: 'OP01-024', target_id: 586178, why: 'on the box: the PRB01 alternate art' },
  g24305: { number: 'PRB02-005', target_id: 653266, why: 'on the box: its alternate art' },
  // ----- decks -----
  g3189: { number: 'ST01-001', target_id: 288228, why: "the deck's leader, on the box" },
  g17659: { number: 'ST01-001', target_id: 412113, why: "the deck's leader, on the box" },
  g22956: { number: 'ST08-011', target_id: 503236, why: 'on the box (Luffy on the Going Merry)' },
  g23243: { number: 'ST10-002', target_id: 525045, why: "the deck's leader, on the box" },
  g23349: { number: 'ST13-003', target_id: 543624, why: "the deck's leader, on the box" },
  g23489: { number: 'ST14-001', target_id: 548412, why: "the deck's leader, on the box" },
  g23491: { number: 'ST16-005', target_id: 581005, why: "the deck's own Luffy (the box shows Uta)" },
  g23493: { number: 'OP05-060', target_id: 581021, why: "the deck's leader, on the box" },
  g23991: { number: 'ST21-001', target_id: 615565, why: "the deck's leader, on the box" },
  g24285: { number: 'OP09-061', target_id: 632776, why: "the deck's leader, on the box" },
  g24306: { number: 'ST21-001', target_id: 656655, why: "the Luffy Deck's leader" },
  g24575: { number: 'ST29-001', target_id: 671547, why: "the deck's leader, on the box" },
  g24678: { number: 'ST30-001', target_id: 693257, why: "the deck's leader (Luffy & Ace), on the box" },
  g24749: { number: 'ST21-001', target_id: 706313, why: "the deck's leader, on the box in its new art" },
  g24708: { number: 'OP15-098', target_id: 716429, why: "the Luffy Deck's leader" },
  // ----- release events -----
  g24498: { number: 'ST01-012', target_id: 661882, why: 'on the 3 Brothers Pack wrapper' },
  g24834: { number: 'OP18-036', target_id: 733350, why: "best guess: matches the set's green Luffy leader (no Luffy on the pack)" },
  // ----- promo products -----
  't:tournamentpackvol1': { number: 'P-006', target_id: 455800, why: 'on the pack wrapper' },
  't:winnerpackvol1': { number: 'P-006', target_id: 457018, why: 'best guess: as on the Tournament Pack Vol. 1 wrapper (this one shows Yamato)' },
  't:cs2023celebrationpack': { number: 'P-007', target_id: 525315, why: 'the one you own (the wrapper shows Law)' },
  't:sealedbattle2023vol1': { number: '#518691', target_id: 518691, why: 'best guess: the standard art (no picture of the pack)' },
  't:sealedbattlekitvol1': { number: 'P-047', target_id: 518694, why: 'on the kit wrapper' },
  't:1stanniversarytournament': { number: 'P-037', target_id: 520772, why: 'the prize everyone got (P-041 was for winners)' },
  't:offlineregional2024vol2': { number: 'P-041', target_id: 544782, why: 'best guess: the Gear 5 Four Emperors headline card' },
  't:onlineregional2024vol2': { number: 'P-041', target_id: 544783, why: 'best guess: the Gear 5 Four Emperors headline card' },
  't:premiumcardcollectionliveactionedition': { number: 'P-047', target_id: 546710, why: "the collection's leader, shown first" },
  't:englishversion2ndanniversaryset': { number: 'OP09-061', target_id: 635473, why: 'on the set: the Four Emperors art' },
  't:3rdanniversarytreasurecampaignpack': { number: 'ST21-014', target_id: 661704, why: "the campaign's headline card" },
  't:englishversion3rdanniversaryset': { number: 'OP13-118', target_id: 710700, why: 'on the storage box' },
};
