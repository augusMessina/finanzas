import type { RuleDirection, RuleField } from './rules.ts';

/**
 * Default categorization rules: a set every database gets (international brands) and one per
 * country (local shops, utilities, transport, and the words banks there use for salary, rent,
 * fees…). A fresh database gets the common set plus its country's set (see ruleCountry()).
 *
 * Patterns are regular expressions on normalized text: lowercase, accents removed (ø, æ, ß and
 * ł stay as they are). Banks truncate card merchants (CaixaBank: 17 characters), so prefer
 * prefixes and \b word boundaries for short names. Adding a country: add an entry to COUNTRY_RULES
 * with whichever categories it needs; the tests check every pattern compiles.
 */

export interface SeedRule {
  /** The category's seed key (see DEFAULT_CATEGORIES). */
  category: string;
  field: RuleField;
  matchType: 'regex';
  pattern: string;
  direction?: RuleDirection;
}

type RuleCategory = (typeof RULE_ORDER)[number];
type Fragments = Partial<Record<RuleCategory, string>>;

/**
 * The order rules are checked in (first match wins), and what each looks at. Specific
 * categories come before generic ones; Bizum is last (only payments nothing else recognised).
 */
const RULE_ORDER = ['salary', 'interest', 'taxes', 'fees', 'housing', 'utilities', 'subscriptions', 'groceries', 'restaurants', 'travel', 'transport', 'health', 'insurance', 'leisure', 'shopping', 'cash', 'bizum'] as const;
const RULE_SPEC: Partial<Record<RuleCategory, { field: RuleField; direction?: RuleDirection }>> = {
  salary: { field: 'description', direction: 'in' },
  interest: { field: 'description' },
  fees: { field: 'description', direction: 'out' },
  cash: { field: 'description' },
  bizum: { field: 'description' },
};

/** International brands and words, in every database. */
const COMMON: Fragments = {

  salary: String.raw`\bsalary\b|\bpayroll\b`,
  interest: String.raw`\binterest\b`,
  subscriptions: String.raw`netflix|spotify|\bhbo|max\.com|disney|prime video|primevideo|amazon prime|apple\.com|itunes|google play|google \*|youtube|openai|chatgpt|anthropic|claude\.ai|cloudflare|github|dropbox|icloud|microsoft|adobe|patreon|crunchyroll|\bdazn|audible|\bnotion|1password|bitwarden|nordvpn|proton|basic.?fit|mcfit|duolingo|discord|linkedin|\bcanva\b`,
  groceries: String.raw`\blidl\b|\baldi\b|carrefour|\bspar\b|\beurospar\b`,
  restaurants: String.raw`restaurant|burger king|mcdonald|\bkfc\b|starbucks|subway\b|domino|five guys|pizza hut|wolt|uber ?\*? ?eats|deliveroo|just eat|\bglovo`,
  travel: String.raw`ryanair|easyjet|wizz ?air|vueling|lufthansa|air france|\bklm\b|transavia|eurowings|norwegian air|\bsas\b|booking\.com|airbnb|\bhotel|expedia|trainline|flixbus|hostel`,
  transport: String.raw`\buber\b(?! ?\*? ?eats)|\bbolt\b|free ?now|\btaxi|\bshell\b|\besso\b|\bbp\b|totalenergies|\bparking`,
  health: String.raw`pharma|dental|\bclinic`,
  insurance: String.raw`allianz|\baxa\b|generali|zurich|\bergo\b`,
  leisure: String.raw`steam|blizzard|battle\.net|instant gaming|\bg2a|eneba|twitch|playstation|nintendo|xbox|epic games|riot games|ticketmaster|eventbrite|kinepolis`,
  shopping: String.raw`amazon|\bamzn|aliexpress|shein|temu|primark|\bzara\b|\bh&m\b|uniqlo|decathlon|\bikea\b|media ?markt|zalando|vinted|\bebay\b|\betsy\b|sephora|\bnike\b|adidas|foot locker|jd sports|xiaomi|apple store|flying tiger|tiger store|\baction\b|pull ?(?:&|and) ?bear|bershka|stradivarius|\bmango\b|massimo dutti|rituals|douglas|\blego\b`,
  cash: String.raw`\batm\b`,
};

export const RULE_COUNTRIES = ['ES', 'PT', 'FR', 'BE', 'NL', 'DE', 'AT', 'IT', 'IE', 'GB', 'PL', 'SE', 'DK', 'FI', 'NO'] as const;
export type RuleCountry = (typeof RULE_COUNTRIES)[number];

const COUNTRY_RULES: Record<RuleCountry, Fragments> = {
  // Spain
  ES: {
    salary: String.raw`\bn.mina\b|\bsalario\b|\bpaga extra`,
    interest: String.raw`\bintereses\b|liquidacion (?:de )?intereses|liquidacion dineraria|\bremuneracion\b|\brendimientos?\b`,
    taxes: String.raw`\baeat\b|agencia (?:estatal|tributaria)|\bhacienda\b|\btributos\b|\bibi\b|\bimpuesto|\bayuntamiento\b|\bmulta\b|\bdgt\b|seguridad social|tesoreria general`,
    fees: String.raw`\bcomision|mantenimiento (?:de )?cuenta|cuota (?:de )?(?:mantenimiento|tarjeta)|intereses deudores|descubierto`,
    housing: String.raw`alquiler|\balq\.|arrendamiento|comunidad (?:de )?propietarios|hipoteca`,
    utilities: String.raw`iberdrola|endesa|naturgy|holaluz|totalenergies|canal de isabel|aguas de |\bdigi\b|movistar(?!\+)|telefonica|vodafone|\borange\b|masmovil|yoigo|pepephone|simyo|\blowi\b|jazztel|finetwork|gas natural`,
    subscriptions: String.raw`netflix|spotify|\bhbo|max\.com|disney|prime video|primevideo|amazon prime|apple\.com|itunes|google \*|youtube|openai|chatgpt|anthropic|claude\.ai|cloudflare|github|teleparty|dropbox|icloud|microsoft|adobe|patreon|crunchyroll|\bdazn|movistar\+|filmin|audible|\bnotion|1password|bitwarden|nordvpn|proton|gimnasio|basic.?fit|altafit|mcfit|vivagym|duolingo|discord`,
    groceries: String.raw`mercadona|carrefour|\blidl\b|^dia\b|\bdia \d|supermercados dia|alcampo|\baldi\b|ahorramas|supahorro|eroski|hipercor|supercor|\bconsum\b|caprabo|bonpreu|\bgadis\b|\bfroiz\b|\bspar\b|simply|el corte ingles super|sanchez romero|masymas|condis|coviran|family cash|hiperdino|supermercado|fruteria|carniceria|panaderia|\balimentacio`,
    restaurants: String.raw`restaurante?|\brest\.|\bbar\b|cafeteria|\bcafe\b|\bbk \d|burger king|mcdonald|five guys|krispy|telepizza|domino|\bkfc\b|starbucks|montaditos|\bvips\b|goiko|foster|ginos|\btgb\b|tagliatella|\bglovo|just eat|uber ?\*? ?eats|deliveroo|pizzeria|sushi|kebab|taberna|cerveceria|meson|asador|churreria|heladeria|pasteleria|rodilla|popeyes|\bplk\d|taco bell|tim hortons|carl.?s jr|\bwendy|\bsubway\b|papa john|\bdunkin`,
    travel: String.raw`ryanair|vueling|iberia|air europa|air france|transavia|easyjet|\bklm\b|lufthansa|aerolineas|\baerop|booking\.com|airbnb|\bhotel|expedia|edreams|\bhostal|trainline|\biryo\b|ouigo|flixbus`,
    transport: String.raw`autopista|\bpeaje|telpark|parking|aparcamiento|empark|\bsaba\b|\bcrtm\b|metro de madrid|\bemt\b|renfe|cercanias|\balsa\b|avanza|blablacar|cabify|\buber\b(?! ?\*? ?eats)|\bbolt\b|free ?now|\btaxi|gasolinera|\bbp\b|repsol|cepsa|moeve|\bgalp\b|\bshell\b|petronor|ballenoil|plenoil|petroprix|\bitv\b`,
    health: String.raw`farmacia|\bfcia\b|clinica|dental|dentista|hospital|\bmedic|optica|sanitas|adeslas|\bdkv\b|\basisa\b|fisioterap|psicolog|podolog|laboratorio|quiron|vithas|afflelou`,
    insurance: String.raw`\bseguro|mapfre|mutua|linea directa|allianz|\baxa\b|generali|\breale\b|zurich|caser|santalucia|ocaso`,
    leisure: String.raw`steam|blizzard|battle\.net|instant gaming|\bg2a|eneba|twitch|playstation|nintendo|xbox|epic games|riot games|cinesa|yelmo|kinepolis|\bcines?\b|teatro|ticketmaster|entradas|eventbrite|museo|bolera|escape room|parque de atracciones|parque warner|\bzoo\b`,
    shopping: String.raw`amazon|\bamzn|aliexpress|shein|temu|primark|\bzara\b|\bh&m\b|pull ?(?:&|and) ?bea|bershka|stradivarius|\bmango\b|uniqlo|decathlon|el corte ingles|\bikea\b|leroy merlin|bricomart|bauhaus|media ?markt|pccomponentes|\bfnac\b|worten|xiaomi|miniso|flying tiger|pop mart|regalos|zalando|vinted|wallapop|\bebay\b|\betsy\b|sephora|druni|primor|gamestop|game stop|juguet|libreria|papeleria|casa del libro|\bnike\b|adidas|foot locker|sprinter|jd sports|lefties|kiabi|springfield|cortefiel|massimo dutti|oysho|douglas|rituals|mr ?diy|\bbazar\b|devolucion compra`,
    cash: String.raw`\breint\.?\s?cajero|reintegro|\bcajero\b|retirada (?:de )?efectivo|disposicion (?:de )?efectivo`,
    bizum: String.raw`\bbizum\b`,
  },
  // Portugal
  PT: {
    salary: String.raw`vencimento|\bordenado\b|\bsalario\b`,
    interest: String.raw`\bjuros\b`,
    taxes: String.raw`autoridade tributaria|\bat - |financas|\bimi\b|\biuc\b|seguranca social|\bmulta\b`,
    fees: String.raw`comissao|manutencao (?:de )?conta|imposto do selo|anuidade`,
    housing: String.raw`\brenda\b|arrendamento|condominio|prestacao (?:habitacao|credito)`,
    utilities: String.raw`\bedp\b|galp energia|endesa|goldenergy|iberdrola|epal|aguas (?:de|do)|\bmeo\b|nos comunica|vodafone|nowo|digi`,
    groceries: String.raw`pingo doce|continente|minipreco|intermarche|auchan|\bmercadona\b|\bel corte ingles\b|\bcoviran\b|supermercado`,
    restaurants: String.raw`restaurante|\bcafe\b|pastelaria|tasca|cervejaria|telepizza|h3\b`,
    travel: String.raw`\btap\b|tap air|\bsata\b|azores airlines`,
    transport: String.raw`comboios|metro (?:de )?lisboa|metro do porto|carris|via verde|brisa|portagem|\bgalp\b|repsol|prio\b|\bemel\b`,
    health: String.raw`farmacia|clinica|hospital|cuf\b|luz saude|lusiadas|multicare|medis`,
    insurance: String.raw`\bseguro|fidelidade|tranquilidade|ageas|ok teleseguro|liberty`,
    leisure: String.raw`\bnos cinemas|cinema|teatro|bilheteira|ticketline`,
    shopping: String.raw`\bfnac\b|worten|el corte ingles|leroy merlin|\bstaples\b|radio popular|bertrand|wells\b`,
    cash: String.raw`levantamento|multibanco`,
  },
  // France
  FR: {
    salary: String.raw`\bsalaire\b|\bpaie\b|\bremuneration\b`,
    interest: String.raw`\binterets\b|livret a`,
    taxes: String.raw`\bdgfip\b|impot|\bimpots\b|tresor public|\burssaf\b|amende|\bants\b|taxe (?:fonciere|habitation)`,
    fees: String.raw`\bfrais\b|cotisation (?:carte|offre|compte)|commission|agios`,
    housing: String.raw`\bloyer\b|syndic|copropriete|charges locatives|pret immo|echeance pret`,
    utilities: String.raw`\bedf\b|engie|totalenergies electricite|ekwateur|\bveolia\b|\bsuez\b|eau de|\borange\b|\bsfr\b|bouygues telecom|\bfree (?:mobile|telecom)|\bsosh\b|red by sfr`,
    subscriptions: String.raw`canal ?\+|deezer|molotov|salle de sport|fitness park|keep cool|neoness`,
    groceries: String.raw`leclerc|auchan|intermarche|\bsuper u\b|\bhyper u\b|\bu express\b|monoprix|franprix|\bcasino\b|picard|grand frais|\bcora\b|biocoop|naturalia|\bnetto\b|leader price|boulangerie|\bmarche\b|\bg20\b|coccinelle`,
    restaurants: String.raw`\bbrasserie\b|\bcafe\b|boulangerie patisserie|creperie|\bquick\b|buffalo grill|hippopotamus|flunch|courtepaille|paul\b|brioche doree`,
    travel: String.raw`\bsncf\b|ouigo|\btgv\b|air france|corsair|\bvolotea\b`,
    transport: String.raw`\bratp\b|navigo|\bsncf\b|transilien|\btcl\b|\btisseo\b|peage|autoroute|\bvinci\b|\bsanef\b|\baprr\b|\bindigo\b|\bagip\b|intermarche carbu|leclerc carbu`,
    health: String.raw`pharmacie|\bmedecin|docteur|doctolib|laboratoire|opticien|\bmutuelle\b|cpam|ameli|kine|osteopathe|\bdentiste`,
    insurance: String.raw`assurance|\bmaif\b|\bmacif\b|\bmatmut\b|\bmaaf\b|\bgmf\b|groupama|\bmma\b|harmonie mutuelle`,
    leisure: String.raw`\bugc\b|pathe|gaumont|\bmk2\b|cinema|theatre|\bfnac spectacles|musee`,
    shopping: String.raw`\bfnac\b|\bdarty\b|boulanger|leroy merlin|castorama|\bbricomarche\b|\bkiabi\b|cdiscount|la redoute|\bgifi\b|\bnocibe\b|cultura\b|\bcelio\b|\bjules\b`,
    cash: String.raw`retrait (?:dab|gab|especes)|\bretrait\b`,
  },
  // Belgium
  BE: {
    salary: String.raw`\bsalaire\b|\bloon\b|\bsalaris\b|\bremuneration\b|\bwedde\b`,
    interest: String.raw`\binterets\b|\brente\b|\binteresten\b`,
    taxes: String.raw`spf finances|fod financien|\bimpot|belasting|precompte|onroerende voorheffing|\bamende|\bboete\b`,
    fees: String.raw`\bfrais\b|\bkosten\b|cotisation|bijdrage (?:kaart|rekening)|beheerskosten`,
    housing: String.raw`\bloyer\b|\bhuur\b|syndic|\bpret hypothecaire|hypothecaire lening|woonkrediet`,
    utilities: String.raw`engie|luminus|\beneco\b|totalenergies|\bvivaqua\b|\bswde\b|de watergroep|farys|\bproximus\b|\btelenet\b|\borange\b|\bvoo\b|\bscarlet\b|mobile vikings`,
    groceries: String.raw`delhaize|colruyt|\bokay\b|\bspar\b|carrefour|albert heijn|\bcora\b|intermarche|\bproxy\b|bon'?ap|boucherie|bakkerij|boulangerie`,
    restaurants: String.raw`\bcafe\b|brasserie|\bquick\b|exki|le pain quotidien|panos`,
    travel: String.raw`brussels airlines|\btui\b|\bsncb\b|\bnmbs\b|thalys|eurostar`,
    transport: String.raw`\bsncb\b|\bnmbs\b|\bstib\b|\bmivb\b|\bde lijn\b|\btec\b|interparking|\bq-park\b|\bq8\b|\bdats ?24\b|\btexaco\b|\blukoil\b`,
    health: String.raw`pharmacie|apotheek|\bmutualite|ziekenfonds|mutualia|partena|solidaris|\bdokter|\bmedecin|tandarts|dentiste`,
    insurance: String.raw`assurance|verzekering|\bag insurance|\bageas\b|ethias|\bkbc verz|belfius verz|baloise|\bp&v\b`,
    leisure: String.raw`kinepolis|\bugc\b|cinema|bioscoop|theatre|theater`,
    shopping: String.raw`\bfnac\b|\bkrefel\b|vanden borre|\bbol\.com|coolblue|\bbrico\b|\bgamma\b|\bhubo\b|\bhema\b|\bzeeman\b|\bkruidvat\b|\bdi\b`,
    cash: String.raw`retrait|geldopname|bancontact.*retrait|\bcash\b`,
  },
  // Netherlands
  NL: {
    salary: String.raw`\bsalaris\b|\bloon\b|\bwedde\b|\bsalarisbetaling`,
    interest: String.raw`\brente\b`,
    taxes: String.raw`belastingdienst|gemeente(?:lijke)? belasting|waterschap|\bcjib\b|\brdw\b|\bboete\b`,
    fees: String.raw`\bkosten\b|pakketkosten|betaalpakket`,
    housing: String.raw`\bhuur\b|hypotheek|\bvve\b|woningcorporatie|\bservicekosten`,
    utilities: String.raw`vattenfall|\beneco\b|essent|greenchoice|budget energie|vandebron|\bwaternet\b|\bvitens\b|\bevides\b|\bbrabant water|\bkpn\b|ziggo|\bodido\b|t-mobile|\btele2\b|\bsimyo\b`,
    subscriptions: String.raw`\bvideoland\b|\bnlziet\b|sportschool|\bbasic-?fit|\bsportcity\b`,
    groceries: String.raw`albert heijn|\bah to go\b|\bah \d|\bjumbo\b|\bplus\b|\bdirk\b|\bdekamarkt\b|\bcoop\b|\bvomar\b|\bhoogvliet\b|\bpoiesz\b|\bspar\b|\bpicnic\b|\bcrisp\b|\bekoplaza\b`,
    restaurants: String.raw`\bcafe\b|\beetcafe|\bfebo\b|\bthuisbezorgd\b|new york pizza|\bdominos?\b`,
    travel: String.raw`\bklm\b|transavia|corendon|\btui\b|\bsunweb\b`,
    transport: String.raw`\bns\b|ns groep|\bov-?chipkaart|translink|\bgvb\b|\bret\b|\bhtm\b|arriva|connexxion|\bqbuzz\b|\bq-park\b|parkeren|\bparkmobile\b|\byellowbrick\b|\btango\b|\btinq\b|\bgulf\b`,
    health: String.raw`apotheek|huisarts|tandarts|fysiotherap|\bzorgverzekeraar|\bcz\b|\bvgz\b|zilveren kruis|menzis|\bdsw\b|\bonvz\b`,
    insurance: String.raw`verzekering|\bcentraal beheer\b|\binshared\b|\bnn\b|\bachmea\b|\bfbto\b|\bunive\b|\binterpolis\b|\bohra\b`,
    leisure: String.raw`\bpathe\b|\bvue\b|bioscoop|theater|museumkaart|\bticketmaster\b|\befteling\b`,
    shopping: String.raw`\bbol\.com|coolblue|\bhema\b|\bblokker\b|\baction\b|\bkruidvat\b|\betos\b|\bgamma\b|\bpraxis\b|\bkarwei\b|\bwehkamp\b|\bzeeman\b|\bwibra\b|\bbijenkorf\b|\bmediamarkt\b`,
    cash: String.raw`geldopname|geldautomaat|\bgeldmaat\b`,
  },
  // Germany
  DE: {
    salary: String.raw`\bgehalt\b|\blohn\b|\bbezuge\b|\blohn/gehalt`,
    interest: String.raw`\bzinsen\b|habenzins|\bzinsgutschrift`,
    taxes: String.raw`finanzamt|\bsteuer|rundfunkbeitrag|beitragsservice|\bgez\b|bussgeld|\bkfz-steuer|stadtkasse|gemeindekasse`,
    fees: String.raw`kontofuhrung|\bentgelt|gebuhr|\bgebuehr|abschluss|kartenpreis|jahrespreis`,
    housing: String.raw`\bmiete\b|mietzahlung|hausgeld|nebenkosten|\bwohnung|hausverwaltung|darlehen|baufinanzierung`,
    utilities: String.raw`stadtwerke|\beon\b|\be\.on\b|vattenfall|\benbw\b|\brwe\b|\byello\b|lichtblick|\btibber\b|\bostrom\b|telekom|vodafone|\bo2\b|telefonica germany|1&1|\bcongstar\b|\bfreenet\b|\bdrillisch\b|\bpyur\b`,
    subscriptions: String.raw`\bsky deutschland|\bwow\b|\bwaipu\b|\bjoyn\b|rtl\+|fitx|mcfit|\bclever fit|urban sports|\bgymondo\b`,
    groceries: String.raw`\brewe\b|\bedeka\b|kaufland|\bnetto\b|\bpenny\b|\bnorma\b|\bglobus\b|\btegut\b|\bmarktkauf\b|\bbiomarkt\b|\balnatura\b|\bdenns\b|\bflink\b|\bgorillas\b|backerei|backhaus|\bbaecker`,
    restaurants: String.raw`gaststatte|\bimbiss\b|\bcafe\b|\bdoner\b|lieferando|\bvapiano\b|\bnordsee\b|\bbackwerk\b`,
    travel: String.raw`condor|\btuifly\b|\bfti\b|\bcheck24 reise`,
    transport: String.raw`\bdb vertrieb|deutsche bahn|\bdb bahn\b|bahn\.de|deutschlandticket|\bbvg\b|\bmvg\b|\bhvv\b|\bvrr\b|\bvbb\b|\bkvb\b|\brmv\b|\baral\b|\bjet\b|\bavia\b|tankstelle|\bparkhaus|\bapcoa\b|\bcontipark\b|\bshare now\b|\bsixt\b`,
    health: String.raw`apotheke|\barzt|zahnarzt|praxis dr|\bklinik|\bdocmorris\b|\bshop apotheke|\bfielmann\b|\bapollo optik|physiotherap`,
    insurance: String.raw`versicherung|\bhuk\b|huk-coburg|\bdevk\b|\bdebeka\b|\bsignal iduna|\br\+v\b|\bwgv\b|\bcosmosdirekt|\bcheck24 vers|\bthe? techniker|\btk\b|\baok\b|\bbarmer\b|\bdak\b`,
    leisure: String.raw`\bcinemaxx\b|\bcineplex\b|\buci\b|\bkino\b|theater|\beventim\b|museum`,
    shopping: String.raw`\bdm-drogerie|\bdm drogerie|\brossmann\b|\bmuller\b|\bsaturn\b|\botto\b|\bthalia\b|\bobi\b|\bbauhaus\b|\bhornbach\b|\btoom\b|\bhagebau\b|\btedi\b|\bkik\b|\bdeichmann\b|\bc&a\b|\btk maxx\b|\bgaleria\b|\bdouglas\b|\babout you\b`,
    cash: String.raw`geldautomat|\bbargeld|barauszahlung|\bga \d|auszahlung`,
  },
  // Austria
  AT: {
    salary: String.raw`\bgehalt\b|\blohn\b|\bbezuge\b`,
    interest: String.raw`\bzinsen\b|habenzins`,
    taxes: String.raw`finanzamt|\bsteuer|\bgis\b|\bogk\b|\bsvs\b|magistrat|strafverfugung|\bbussgeld`,
    fees: String.raw`kontofuhrung|\bentgelt|gebuhr|kontopaket|kartengebuhr`,
    housing: String.raw`\bmiete\b|\bbetriebskosten\b|hausverwaltung|wohnbau|genossenschaft|kredit rate`,
    utilities: String.raw`wien energie|\bevn\b|\bverbund\b|\bkelag\b|energie ag|salzburg ag|\btiwag\b|\ba1\b|magenta|\bdrei\b|\bhot\b telekom|\bspusu\b|\bhot\.at\b`,
    groceries: String.raw`\bbilla\b|\bspar\b|\binterspar\b|\bhofer\b|\bpenny\b|\bmpreis\b|\bunimarkt\b|\bmerkur\b|\bnah ?& ?frisch\b|backerei|\banker\b|\bstroeck\b`,
    restaurants: String.raw`gasthaus|\bwirt\b|\bheuriger\b|\bcafe\b|\bmjam\b|\bnordsee\b`,
    travel: String.raw`austrian airlines|\baua\b`,
    transport: String.raw`\bobb\b|\boebb\b|wiener linien|westbahn|\basfinag\b|vignette|\bomv\b|\beni\b|\bavanti\b|\bjet\b|\bturmol\b|\bbp\b|parkgarage|\bwipark\b|handyparken`,
    health: String.raw`apotheke|\barzt|zahnarzt|\bordination\b|\bklinik|\bhartlauer\b`,
    insurance: String.raw`versicherung|\buniqa\b|wiener stadtische|\bdonau versicherung|\bgrawe\b|\bmerkur versicherung`,
    leisure: String.raw`\bcineplexx\b|\bkino\b|theater|\boeticket\b|museum`,
    shopping: String.raw`\bdm\b drogerie|\bdm-drogerie|\bbipa\b|\bmuller\b|\bmediamarkt\b|\bsaturn\b|\bobi\b|\bbauhaus\b|\bhornbach\b|\bxxxlutz\b|\bmomax\b|\bkika\b|\bleiner\b|\blibro\b|\bthalia\b|\bdeichmann\b|\bc&a\b|\bpeek & cloppenburg\b`,
    cash: String.raw`geldautomat|\bbankomat\b|\bbargeld|behebung`,
  },
  // Italy
  IT: {
    salary: String.raw`stipendio|emolumenti|\bretribuzione\b|\bcedolino\b|\bpensione\b`,
    interest: String.raw`\binteressi\b`,
    taxes: String.raw`agenzia (?:delle )?entrate|\bf24\b|\bimu\b|\btari\b|\btasi\b|\binps\b|\binail\b|bollo auto|pagopa|\bmulta\b|verbale`,
    fees: String.raw`commissioni|canone (?:conto|mensile|carta)|spese (?:tenuta|di gestione)|imposta (?:di )?bollo`,
    housing: String.raw`affitto|canone (?:di )?locazione|condominio|\bmutuo\b|rata mutuo`,
    utilities: String.raw`\benel\b|\beni plenitude\b|plenitude|\bedison\b|\ba2a\b|\bhera\b|\biren\b|\bacea\b|sorgenia|\btim\b|telecom italia|vodafone|windtre|\bwind\b|\biliad\b|fastweb|\bho\.? mobile\b|\bkena\b|very mobile|acquedotto`,
    subscriptions: String.raw`\bsky italia\b|\bnow tv\b|\btimvision\b|\bmediaset infinity\b|\bpalestra\b|virgin active|\bmcfit\b`,
    groceries: String.raw`esselunga|\bconad\b|\bcoop\b|\bipercoop\b|eurospin|\bpam\b|\bdespar\b|\binterspar\b|carrefour market|\bcrai\b|\bsigma\b|\bmd\b|\bpenny\b|\btigre\b|\bbennet\b|\biper\b|\bfamila\b|\bnaturasi\b|panificio|alimentari|supermercato|\btodis\b|\bin's\b`,
    restaurants: String.raw`ristorante|trattoria|osteria|pizzeria|\bbar\b|caffe|\bcaffetteria\b|gelateria|pasticceria|autogrill|\bspizzico\b|\bold wild west\b|\broadhouse\b|\bjust eat\b`,
    travel: String.raw`\bita airways\b|\balitalia\b|trenitalia|italo|\bntv\b|\bvolotea\b|\bmoby\b|\bgnv\b|tirrenia`,
    transport: String.raw`trenitalia|italo treno|\bitalo\b|\batm milano|\batac\b|\bgtt\b|\bactv\b|telepass|autostrade|\bpedaggio|\beni\b|\bq8\b|\btamoil\b|\besso\b|\bparcheggio|easypark|\benjoy\b|\bfree2move\b`,
    health: String.raw`farmacia|parafarmacia|\bmedico\b|\bdentista\b|\bstudio medico|\bclinica\b|\bospedale\b|\bticket sanitario|\basl\b|\bottica\b|\bpoliambulatorio`,
    insurance: String.raw`assicurazion|\bunipol\b|unipolsai|\bgenerali\b|\breale mutua|\bcattolica\b|\bvittoria\b|\bprima assicurazioni|\bgenertel\b|\bverti\b|\blinear\b|\bconte\.it\b|\bhelvetia\b`,
    leisure: String.raw`\buci cinemas\b|\bthe space\b|cinema|teatro|ticketone|\bvivaticket\b|\bmuseo\b`,
    shopping: String.raw`mediaworld|unieuro|\beuronics\b|\bexpert\b|\bobi\b|\bleroy merlin\b|\bbricoman\b|\bcoin\b|\bovs\b|\bupim\b|\bcalzedonia\b|\bintimissimi\b|\btezenis\b|\bgeox\b|\bfeltrinelli\b|\bmondadori\b|\bacqua ?& ?sapone\b|\btigota\b|\bkiko\b|\bpiazza italia\b|\bzara home\b|\btiger\b`,
    cash: String.raw`prelievo|prelevamento|\bbancomat\b`,
  },
  // Ireland
  IE: {
    salary: String.raw`\bsalary\b|\bwages\b|\bpayroll\b`,
    taxes: String.raw`revenue commissioners|\brevenue\b|motor tax|property tax|local property|\bdsp\b|\bfine\b`,
    fees: String.raw`\bfee\b|\bfees\b|maintenance fee|stamp duty`,
    housing: String.raw`\brent\b|mortgage|management company|\brtb\b`,
    utilities: String.raw`electric ireland|\bbord gais|\bsse airtricity|\benergia\b|\bpinergy\b|flogas|irish water|uisce eireann|\beir\b|\bvirgin media\b|\bvodafone\b|\bthree\b|\bgomo\b|\btesco mobile|\bsky ireland`,
    subscriptions: String.raw`\bsky\b|\bnow tv\b|\bflyefit\b|\bben dunne gym\b|\bwestwood\b|\bperfect fit\b`,
    groceries: String.raw`\btesco\b|dunnes|supervalu|\bcentra\b|\bspar\b|\bmace\b|\bgala\b|\bcostcutter\b|\bmarks ?& ?spencer|\bm&s\b`,
    restaurants: String.raw`\bcafe\b|\bpub\b|\bbar\b|supermacs|eddie rockets|\bnandos\b|\bbutlers\b|\bcostas?\b|\binsomnia\b|\bdeliveroo\b|\bjust eat\b`,
    travel: String.raw`aer lingus|\bryanair\b|\birish rail\b|\birish ferries\b|stena line`,
    transport: String.raw`\bleap\b|\bluas\b|dublin bus|bus eireann|irish rail|iarnrod|\bdart\b|\beflow\b|\btoll\b|\bcircle k\b|\bapplegreen\b|\btopaz\b|\bmaxol\b|\bemo\b|\bnct\b|\bfreenow\b`,
    health: String.raw`pharmacy|chemist|boots|\bgp\b|doctor|\bdentist|\bvhi\b|laya|irish life health|\blevel health`,
    insurance: String.raw`insurance|\baviva\b|\bfbd\b|\bzurich\b|\bliberty\b|\baxa\b|\birish life\b|\bnew ireland\b|\ban post insurance`,
    leisure: String.raw`\bomniplex\b|\bimc\b|\bcineworld\b|\bodeon\b|cinema|\btheatre\b|ticketmaster`,
    shopping: String.raw`\bpenneys\b|\bprimark\b|\bargos\b|\bharvey norman\b|\bcurrys\b|\bdid electrical\b|\bwoodies\b|\bb&q\b|\btk maxx\b|\bbrown thomas\b|\barnotts\b|\beason\b|\bnext\b|\bsmyths\b`,
    cash: String.raw`cash withdrawal|\batm\b|\bcash\b`,
  },
  // United Kingdom
  GB: {
    salary: String.raw`\bsalary\b|\bwages\b|\bpayroll\b|\bbgc\b.*\bpay\b`,
    taxes: String.raw`\bhmrc\b|council tax|\bdvla\b|tv licen[cs]e|\bpenalty\b|\bfine\b`,
    fees: String.raw`\bfee\b|\bfees\b|overdraft|monthly account fee`,
    housing: String.raw`\brent\b|mortgage|letting|service charge|ground rent`,
    utilities: String.raw`british gas|\boctopus energy|\bedf\b|\beon\b|\be\.on\b|ovo energy|scottish power|\bsse\b|thames water|severn trent|united utilities|anglian water|yorkshire water|\bbt\b|\bee\b|virgin media|\bvodafone\b|\bo2\b|\bthree\b|giffgaff|\bsky\b|talktalk|plusnet|\bvoxi\b|\blebara\b`,
    subscriptions: String.raw`\bnow tv\b|\bbritbox\b|\bpuregym\b|the gym group|\bdavid lloyd\b|\bnuffield\b|\bvirgin active\b`,
    groceries: String.raw`\btesco\b|sainsbury|\basda\b|morrisons|waitrose|\bco-?op\b|\biceland\b|\bm&s\b|marks ?& ?spencer|\bocado\b|\bbudgens\b|\bnisa\b|\bspar\b|\bgreggs\b`,
    restaurants: String.raw`\bcafe\b|\bpub\b|\bnandos\b|\bpret\b|\bcosta\b|\bcaffe nero\b|\bwetherspoon|\bwagamama\b|\bitsu\b|\bwasabi\b|\bdeliveroo\b|\bjust eat\b`,
    travel: String.raw`british airways|\bjet2\b|\blner\b|avanti west|\bgwr\b|eurostar|national express|\bp&o\b|\btui\b`,
    transport: String.raw`\btfl\b|transport for london|oyster|\btrainline\b|national rail|northern rail|southern rail|thameslink|\bgwr\b|\blner\b|scotrail|stagecoach|\bfirst bus\b|arriva|\bcongestion charge\b|\bulez\b|dart charge|\bringgo\b|\bpaybyphone\b|\bjustpark\b|\bncp\b|\besso\b|\btexaco\b|\bgulf\b`,
    health: String.raw`pharmacy|chemist|\bboots\b|superdrug|lloyds pharmacy|\bnhs\b|\bdentist|\bgp\b|\bspecsavers\b|\bvision express\b|\bbupa\b`,
    insurance: String.raw`insurance|\baviva\b|direct line|\badmiral\b|\bchurchill\b|\blv=|\bhastings\b|\bage uk\b|\bsaga\b|\bvitality\b`,
    leisure: String.raw`\bodeon\b|\bvue\b|cineworld|picturehouse|\bshowcase\b|cinema|\btheatre\b|ticketmaster|\bsee tickets\b|\bnational trust\b|\benglish heritage\b`,
    shopping: String.raw`\bargos\b|\bcurrys\b|john lewis|\bnext\b|\bdebenhams\b|\bboots\b|\bb&q\b|\bwickes\b|\bscrewfix\b|\bhomebase\b|\bdunelm\b|\bwilko\b|\bb&m\b|\bhome bargains\b|\bpoundland\b|\btk maxx\b|\bwhsmith\b|\bwaterstones\b|\bsports direct\b|\bhmv\b|\basos\b|\bboohoo\b`,
    cash: String.raw`cash withdrawal|\batm\b|\bcash\b|\blink atm\b`,
  },
  // Poland
  PL: {
    salary: String.raw`wynagrodzenie|\bpensja\b|\bwyplata\b|premia`,
    interest: String.raw`odsetki|kapitalizacja`,
    taxes: String.raw`urzad skarbowy|\bzus\b|\bpit\b|podatek|\bmandat\b|e-urzad`,
    fees: String.raw`opłata|prowizja|oplata za (?:prowadzenie|karte)`,
    housing: String.raw`\bczynsz\b|\bnajem\b|wynajem|wspolnota mieszkaniowa|spoldzielnia|rata kredytu|kredyt hipoteczny`,
    utilities: String.raw`\btauron\b|\bpge\b|\benea\b|\benerga\b|\binnogy\b|e\.on polska|pgnig|\bpolskie gornictwo\b|wodociagi|\bmpwik\b|\borange\b|\bp4 sp|play\.pl|polkomtel|plus gsm|t-mobile|\bupc\b|\bvectra\b|\bnetia\b|\binea\b`,
    subscriptions: String.raw`\bplayer\.pl\b|\bcanal\+ online\b|\bpolsat box\b|\bmultisport\b|\bbenefit systems\b|\bzdrofit\b|\bclick ?fit\b`,
    groceries: String.raw`biedronka|\bzabka\b|\blidl\b|\bdino\b|stokrotka|\bnetto\b|\bpolo ?market\b|\blewiatan\b|\bfreshmarket\b|\bdelikatesy\b|\bfrisco\b|\bintermarche\b|\bauchan\b|\bkaufland\b|\bmila\b|piekarnia|\bspolem\b`,
    restaurants: String.raw`restauracja|\bbar\b|kawiarnia|pizzeria|\bpyszne\.pl\b|\bnorth fish\b|\bmax premium burgers\b|\bpizza hut\b|\bcostas? coffee\b|\bgreen caffe nero\b|\bkfc\b`,
    travel: String.raw`\blot\b|polskie linie lotnicze|\bpkp intercity\b|\bintercity\b|\bkoleo\b|\bwizz ?air\b|\benter air\b`,
    transport: String.raw`\bpkp\b|intercity|\bkoleo\b|\bjakdojade\b|\bztm\b|\bmpk\b|\bskm\b|\bkoleje mazowieckie\b|\bautostrada\b|\bviatoll\b|\be-toll\b|\borlen\b|\blotos\b|\bcircle k\b|\bmoya\b|\bamic\b|\bshell\b|parkowanie|\bmobilet\b|\bskycash\b|\bbolt\b`,
    health: String.raw`apteka|\bluxmed\b|\blux med\b|\bmedicover\b|\benel-med\b|\bdentysta\b|stomatolog|\bprzychodnia\b|\bnfz\b|\bsuper-pharm\b|\bdoz\b`,
    insurance: String.raw`ubezpieczeni|\bpzu\b|\bwarta\b|\bergo hestia\b|\bhestia\b|\bgenerali\b|\ballianz\b|\blink4\b|\buniqa\b|\baviva\b|\bcompensa\b|\bmtu\b`,
    leisure: String.raw`\bcinema city\b|\bmultikino\b|\bhelios\b|\bkino\b|\bteatr\b|\bebilet\b|\bgoingapp\b|\bmuzeum\b`,
    shopping: String.raw`\ballegro\b|\bempik\b|\brossmann\b|\bhebe\b|\bpepco\b|\bsinsay\b|\breserved\b|\bcropp\b|\bmohito\b|\b4f\b|\bccc\b|\bmedia ?expert\b|\brtv euro agd\b|\beuro rtv\b|\bmorele\b|\bx-kom\b|\bcastorama\b|\bobi\b|\bleroy merlin\b|\bjysk\b|\baction\b|\bdealz\b`,
    cash: String.raw`wyplata z bankomatu|bankomat|wyplata gotowki|\bblik wyplata\b|euronet`,
  },
  // Sweden
  SE: {
    salary: String.raw`\blon\b|\bloneutbetalning|\bpension\b`,
    interest: String.raw`\branta\b|\branteutbetalning`,
    taxes: String.raw`skatteverket|\bskatt\b|transportstyrelsen|\bcsn\b|\bfordonsskatt|\bboter\b|\bfelparkering`,
    fees: String.raw`\bavgift\b|arsavgift|kortavgift|\bmanadsavgift`,
    housing: String.raw`\bhyra\b|\bbrf\b|bostadsratt|\bavgift brf|\bhyresvard|\bbolan\b|\bamortering\b`,
    utilities: String.raw`vattenfall|\beon\b|\be\.on\b|fortum|\bgoteborg energi\b|\bellevio\b|\btibber\b|telia|\btele2\b|\btelenor\b|\bhi3g\b|tre\.se|\bcomviq\b|\bhallon\b|\bvimla\b|\bbahnhof\b|\bcom hem\b|\bbredband`,
    subscriptions: String.raw`\bviaplay\b|\bcmore\b|\bsvt\b|\bstorytel\b|\bbookbeat\b|\bnextory\b|\bsats\b|\bfriskis\b|\bnordic wellness\b`,
    groceries: String.raw`\bica\b|\bcoop\b|\bwillys\b|\bhemkop\b|\blidl\b|\bcity gross\b|\bmatsmart\b|\bmathem\b|\bpressbyran\b|\b7-eleven\b|\btempo\b`,
    restaurants: String.raw`\brestaurang\b|\bkafe\b|\bcafe\b|\bmax hamburgare\b|\bmax burgers\b|\bespresso house\b|\bwayne'?s coffee\b|\bfoodora\b|\bwolt\b|\bpizzeria\b`,
    travel: String.raw`\bsas\b|\bnorwegian\b|\bsj\b|\bvy\b|\bmtrx\b|\bflixbus\b|\bstena line\b|\bviking line\b|\btallink\b|\bving\b|\bapollo\b`,
    transport: String.raw`\bsl\b|storstockholms lokaltrafik|\bvasttrafik\b|\bskanetrafiken\b|\bsj\b|\bmtr\b|\btrangselskatt|\bcircle k\b|\bpreem\b|\bokq8\b|\bst1\b|\bingo\b|\bqstar\b|\beasypark\b|\baimo park\b|\bparkster\b|\bvoi\b|\btier\b`,
    health: String.raw`\bapotek|\bkronans\b|\bvardcentral|\bvardguiden\b|\bkry\b|\bdoktor\.se\b|\btandlak|\bfolktandvarden\b`,
    insurance: String.raw`forsakring|\bif\b skadeforsakring|\btrygg-hansa\b|\bfolksam\b|\blansforsakringar\b|\bgjensidige\b|\bdina forsakringar\b`,
    leisure: String.raw`\bsf bio\b|\bfilmstaden\b|biograf|\bteater\b|\btickster\b|\bticketmaster\b|\bmuseum\b`,
    shopping: String.raw`\bclas ohlson\b|\bbiltema\b|\bjula\b|\bkjell\b|\belgiganten\b|\bnetonnet\b|\bwebhallen\b|\bapotea\b|\bahlens\b|\blindex\b|\bkappahl\b|\bdressmann\b|\bbauhaus\b|\bbyggmax\b|\bnormal\b|\badlibris\b|\bakademibokhandeln\b|\bstadium\b|\bxxl\b`,
    cash: String.raw`\buttag\b|\bbankomat\b|\bkontantuttag`,
  },
  // Denmark
  DK: {
    salary: String.raw`\bløn\b|\blon\b|\blønoverførsel|\bpension\b`,
    interest: String.raw`\brenter\b|\brente\b`,
    taxes: String.raw`\bskat\b|skattestyrelsen|\bmotorstyrelsen|\bbøde\b|\bkommune\b`,
    fees: String.raw`\bgebyr\b|\bkortgebyr|\bkontogebyr|\barsgebyr`,
    housing: String.raw`\bhusleje\b|\bboligforening\b|\bejerforening\b|\bandelsbolig\b|\bboliglån|\btotalkredit\b|\brealkredit\b`,
    utilities: String.raw`\bandel energi\b|\bnorlys\b|\bok el\b|\bewii\b|\bhofor\b|\bvandværk|\byousee\b|\btdc\b|\btelia\b|\btelenor\b|\b3dk\b|\bcbb\b|\boister\b|\blebara\b|\bstofa\b|\bwaoo\b`,
    subscriptions: String.raw`\bviaplay\b|\btv ?2 play\b|\bmofibo\b|\bfitness world\b|\bsats\b|\bpuregym\b`,
    groceries: String.raw`\bnetto\b|\bføtex\b|\bfotex\b|\bbilka\b|\brema 1000\b|\bmeny\b|\bspar\b|\bkvickly\b|\bsuperbrugsen\b|\bdagli'?brugsen\b|\bcoop 365\b|\blidl\b|\blovbjerg\b|\bnemlig\b|\b7-eleven\b|\bbager`,
    restaurants: String.raw`\brestaurant\b|\bcafe\b|\bjoe & the juice\b|\bsunset boulevard\b|\bjust eat\b|\bwolt\b|\bpizzeria\b`,
    travel: String.raw`\bsas\b|\bnorwegian\b|\bdsb\b|\bflixbus\b|\bdfds\b|\bscandlines\b|\bmolslinjen\b`,
    transport: String.raw`\bdsb\b|\brejsekort\b|\bmovia\b|\bmetroselskabet\b|\bdinoffentlige\b|\bstorebælt\b|\bstorebaelt\b|\bbrobizz\b|\bcircle k\b|\bq8\b|\bok benzin\b|\bingo\b|\buno-x\b|\beasypark\b|\bparkman\b|\bapcoa\b`,
    health: String.raw`\bapotek\b|\blæge|\blaege|\btandlæge|\btandlaege|\bdanmark sygeforsikring|\bsygeforsikring\b|\bfysioterap`,
    insurance: String.raw`forsikring|\btryg\b|\btopdanmark\b|\balm\.? brand\b|\bcodan\b|\bif\b forsikring|\bgjensidige\b`,
    leisure: String.raw`\bnordisk film\b|\bbiograf\b|\bcinemaxx\b|\bbilletlugen\b|\bticketmaster\b|\btivoli\b|\bmuseum\b`,
    shopping: String.raw`\bmatas\b|\bnormal\b|\bsøstrene grene\b|\bsostrene grene\b|\bflying tiger\b|\bjysk\b|\bilva\b|\bpower\b|\belgiganten\b|\bharald nyborg\b|\bsilvan\b|\bbauhaus\b|\bmagasin\b|\bsalling\b|\bzalando\b|\bproshop\b|\bcomputersalg\b`,
    cash: String.raw`\bhævning\b|\bhaevning\b|kontanthævning|\bpengeautomat\b|\bbankomat\b`,
  },
  // Finland
  FI: {
    salary: String.raw`\bpalkka\b|\bpalkkatulo|\belake\b`,
    interest: String.raw`\bkorko\b|\bkorot\b`,
    taxes: String.raw`verohallinto|\bvero\b|\btraficom\b|ajoneuvovero|\bsakko\b|pysakointivirhemaksu`,
    fees: String.raw`palvelumaksu|kuukausimaksu|\bkorttimaksu`,
    housing: String.raw`\bvuokra\b|\bvastike\b|\bhoitovastike|\bisannointi|\basuntolaina|\blyhennys`,
    utilities: String.raw`\bhelen\b|\bfortum\b|\bvattenfall\b|\boomi\b|\bcaruna\b|\bvesilaitos|\belisa\b|\bdna\b|\btelia\b|\bmoi mobiili\b`,
    subscriptions: String.raw`\bruutu\b|\bc more\b|\byle\b|\bbookbeat\b|\bstorytel\b|\belisa viihde\b|\bfressi\b|\belixia\b|\bfitness24seven\b`,
    groceries: String.raw`\bk-market\b|\bk-supermarket\b|\bk-citymarket\b|\bs-market\b|\bprisma\b|\balepa\b|\blidl\b|\btokmanni\b|\bsiwa\b|\bminimani\b|\bfoodie\b|\bkesko\b`,
    restaurants: String.raw`\bravintola\b|\bkahvila\b|\bhesburger\b|\bwolt\b|\bfoodora\b|\bpizzeria\b|\bmcdonalds\b`,
    travel: String.raw`\bfinnair\b|\bvr\b|\bviking line\b|\btallink\b|\bsilja\b|\bonnibus\b|\bmatkahuolto\b`,
    transport: String.raw`\bhsl\b|\bnysse\b|\bfoli\b|\bvr\b|\bneste\b|\bst1\b|\bteboil\b|\bshell\b|\beasypark\b|\baimo park\b|\bparkman\b|\btier\b|\bvoi\b`,
    health: String.raw`\bapteekki\b|\bterveystalo\b|\bmehilainen\b|\bpihlajalinna\b|\bterveyskeskus\b|\bhammaslaakari|\bfysioterap`,
    insurance: String.raw`vakuutus|\bif\b vakuutus|\blahitapiola\b|\bfennia\b|\bpohjola vakuutus\b|\bturva\b`,
    leisure: String.raw`\bfinnkino\b|\belokuva|\bteatteri\b|\blippupiste\b|\bticketmaster\b|\bmuseo\b`,
    shopping: String.raw`\bverkkokauppa\b|\bgigantti\b|\bpower\b|\bmotonet\b|\bbiltema\b|\bsokos\b|\bstockmann\b|\bclas ohlson\b|\btokmanni\b|\bhalpa-halli\b|\bnormal\b|\bjysk\b|\bk-rauta\b|\bbauhaus\b|\bakateeminen\b|\bsuomalainen kirjakauppa\b|\bintersport\b|\bxxl\b|\bzalando\b`,
    cash: String.raw`\bnosto\b|\botto\b|kateisnosto|\bautomaatti\b`,
  },
  // Norway
  NO: {
    salary: String.raw`\blønn\b|\blonn\b|\bpensjon\b`,
    interest: String.raw`\brenter\b|\brente\b`,
    taxes: String.raw`skatteetaten|\bskatt\b|\bstatens vegvesen\b|\bkommunale avgifter\b`,
    fees: String.raw`\bgebyr\b|\bkortgebyr|\barsavgift`,
    housing: String.raw`\bhusleie\b|\bfelleskostnader\b|\bborettslag\b|\bsameie\b|\bboliglån|\bhuslan\b|\bobos\b`,
    utilities: String.raw`\btibber\b|\bfjordkraft\b|\bhafslund\b|\btensio\b|\belvia\b|\bfortum\b|\btelenor\b|\btelia\b|ice\.no|ice communication|\bonecall\b|\btalkmore\b|\bchili mobil\b|\baltibox\b`,
    subscriptions: String.raw`\bviaplay\b|\btv ?2 play\b|\bnrk\b|\bstorytel\b|\bsats\b|\bevo fitness\b|\b3t\b`,
    groceries: String.raw`\brema 1000\b|\bkiwi\b|\bmeny\b|\bcoop\b|coop extra|\bobs\b|\bspar\b|\bjoker\b|\bbunnpris\b|\boda\b|\bnarvesen\b|\b7-eleven\b|\bbakeri`,
    restaurants: String.raw`\brestaurant\b|\bkafe\b|\bcafe\b|\bpeppes\b|\bburger king\b|\bfoodora\b|\bwolt\b|\bdolly dimples\b|\bstarbucks\b|\bjoe & the juice\b`,
    travel: String.raw`\bnorwegian\b|\bsas\b|\bwideroe\b|\bwiderøe\b|\bvy\b|\bsj nord\b|\bgo-ahead\b|\bhurtigruten\b|\bcolor line\b|\bfjord line\b`,
    transport: String.raw`\bruter\b|\bskyss\b|\batb\b|\bkolumbus\b|\bvy\b|\bautopass\b|\bfjellinjen\b|\bbompeng|\bcircle k\b|\buno-x\b|\besso\b|\bst1\b|\byx\b|\beasypark\b|\bonepark\b|\baimo park\b`,
    health: String.raw`\bapotek\b|\bvitusapotek\b|\bboots apotek\b|\blege\b|\blegevakt\b|\btannlege\b|\bfysioterap|\bhelfo\b`,
    insurance: String.raw`forsikring|\bgjensidige\b|\bif\b skadeforsikring|\bfremtind\b|\btryg\b|\bstorebrand\b|\bklp\b`,
    leisure: String.raw`\bodeon\b|\bnordisk film\b|\bkino\b|\bteater\b|\bticketmaster\b|\bbillettservice\b|\bmuseum\b`,
    shopping: String.raw`\bclas ohlson\b|\bbiltema\b|\bjernia\b|\bpower\b|\belkjøp\b|\belkjop\b|\bkomplett\b|\bxxl\b|\bsport 1\b|\bvinmonopolet\b|\bnille\b|\bnormal\b|\bjysk\b|\bmegaflis\b|\bmaxbo\b|\bobs bygg\b|\bboligsport\b|\bnorli\b|\bcubus\b|\bdressmann\b|\bvita\b`,
    cash: String.raw`\bminibank\b|\bkontantuttak|\buttak\b`,
  },
};

/** Rules that don't fit the one-pattern-per-category shape. */
const EXTRA_RULES: Partial<Record<RuleCountry, SeedRule[]>> = {
  // CaixaBank writes Bizum counterparties as "NOMBRE;APELLIDO;APELLIDO".
  ES: [{ category: 'bizum', field: 'counterparty', matchType: 'regex', pattern: ';' }],
};

/** The default rules for a database in `country` (null: only the common ones), in order. */
export function rulesFor(country: RuleCountry | null): SeedRule[] {
  const local = country ? COUNTRY_RULES[country] : {};
  const out: SeedRule[] = [];
  for (const category of RULE_ORDER) {
    const spec = RULE_SPEC[category] ?? { field: 'any' as const };
    for (const pattern of [local[category], COMMON[category]]) {
      if (pattern) out.push({ category, field: spec.field, matchType: 'regex', pattern, ...(spec.direction && { direction: spec.direction }) });
    }
  }
  return [...out, ...((country && EXTRA_RULES[country]) ?? [])];
}

/** Where a language is mostly spoken, for when the OS region has no rule set. */
const LANGUAGE_COUNTRY: Record<string, RuleCountry> = { es: 'ES', fr: 'FR', de: 'DE', it: 'IT', pt: 'PT', nl: 'NL', pl: 'PL', sv: 'SE', da: 'DK', fi: 'FI', nb: 'NO', no: 'NO' };

/**
 * The country whose rules a fresh database gets: the OS region if there's a set for it, else
 * the country of the OS language (es → ES), else none (common rules only).
 */
export function ruleCountry(systemLocales: readonly string[]): RuleCountry | null {
  const isCountry = (c: string | undefined): c is RuleCountry => !!c && (RULE_COUNTRIES as readonly string[]).includes(c);
  const parsed = systemLocales.flatMap((l) => {
    try {
      return [new Intl.Locale(l.replace('_', '-'))];
    } catch {
      return [];
    }
  });
  for (const l of parsed) if (isCountry(l.region)) return l.region;
  for (const l of parsed) {
    const c = LANGUAGE_COUNTRY[l.language];
    if (c) return c;
  }
  return null;
}
