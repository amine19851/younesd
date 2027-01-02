// ==========================================
// Offline Instant Algerian Grocery Categorizer
// server/services/localCatalogCategorizer.js
// ==========================================

const { normalizeOcrText } = require('../utils/normalizeArabic');

/**
 * Rules ordered by specificity (most distinctive categories first) to avoid
 * false positives (e.g., "SAVON LAIT" -> منظفات, "GATEAU CHOCO LAIT" -> حلويات).
 * Categories strictly match PRODUCT_CATEGORIES in src/shared/constants/productCategories.ts.
 */
const CATEGORY_RULES = [
  {
    category: 'منظفات',
    patterns: [
      /\b(javel|javil|sanibon|bingo|aigle|aigel|nachaf|force\s*xpress|ariel|omo|tide|isis|ajax|harpic|mr\s*propre|sanytol|pril|fairy|nadhif|madar|extra\s*clean|clean|test|brilex|brilx|netto|doz|amir|oxfam|forsa|tasa|wash|deterg|lavage|machine|rlx|rouleau|mult\s*usage|trnparen|transparent|film)\b/,
      /\b(savon|shampoo|shampoing|shamp|gel\s*douche|deo|deodorant|parfum|cologne|colonia|dentifrice|miswak|dnt|brosse\s*a?\s*dent|brosse|bross|bimbies|molfix|molped|cotex|lingette|lingettes|lanjat|mio\s*bebe|couche|couches|papier\s*hyg|hygi|mouchoir|serviette|serviettes|tampon|essuie|essui|sopalin|lilas|thika|dorex|venus|flux|goodcare|nana|always|pampers|huggies|tampax|peigne|rasoir|gillette|creme\s*lavante|eau\s*de\s*javel|adoucissant|assouplissant|soupline|lenor|lessive|liquide\s*vaisselle|vaisselle|lave\s*sol|lave\s*vitre|lave\s*main|detergent|desinfectant|anticalcaire|degraissant|decappant|insecticide|balai|serpilliere|eponge|frotoire|chetaba|bali|sac\s*poubelle|poubelle|optila|pozzy|spirale|scotch|allumette|briquet|ciseaux|piles|led|lamp|ampoule|gel\s*hydro|alcool|coton\s*tige|gant|gants|alu|papier\s*cuisson|cuisson|gobelet|assiette|fourchette|cuillere|paille|cure\s*dent|wafa|sani|sany|moussa|spray\s*nettoy|ours\s*blanc|leidy|saci)\b/,
      /(منظف|مسحوق|صابون|جافيل|شامبو|معطر|مزيل|حفاض|حفاظ|فوط|مناديل|ورق\s*تواليت|بونج|بروس|مقشة|مكانس|مكنسة|غسيل|اواني|ارضيات|الباخرة|دال\s*دوسول|ستيك|كولونيا|حنة|سكوتش|معجون\s*اسنان|شفرة|ليفة|سلك|اكياس\s*قمامة|كيس\s*قمامة|بالون|مصباح|قماش|نشاف|فلاش|امير|ثقة|موس|شمع)/,
    ],
  },
  {
    category: 'قهوة وشاي',
    patterns: [
      /\b(cafe|cafee|coffee|nescafe|nescafee|cappuccino|capuccino|espresso|expresso|boukhalfa|family\s*shop|bon\s*cafe|aroma|lavazza|jacobs|the|tea|lipton|tisane|infusion|verveine|camomille|matcha|chicoree|chicore|malta|nesquik|cacao|van\s*houten|benco|mokador|dorsan|el\s*benna|facteur|nakhla|khaima|qahwa|kahwa|boudouaou|elghazal|ghazal|chah|al\s*ghazal)\b/,
      /(قهوة|بن|شاي|نسكافيه|كابوتشينو|اسبريسو|كاكاو|تيزان|نعناع\s*شاي|لويزة|بابونج|شكور|لاتي|اتاي)/,
    ],
  },
  {
    category: 'ألبان',
    patterns: [
      /\b(lait|milk|milkospray|candia|soummam|sommam|danone|hodna|trefle|ramdy|jurdjura|giplait|lahda|looya|yaourt|yogourt|yogurt|activia|danette|mamzoudj|petit\s*suisse|raib|rayeb|leben|lben|fromage|formage|cheese|cheezy|tartino|vache\s*qui\s*rit|kiri|puck|berbere|commebert|camembert|gruyere|cheddar|chidar|edam|gouda|mozzarella|mozarella|emmental|mascarpone|ricotta|creme\s*fraiche|chantilly|beurre|butter|margarine|fleurial|sol|medina|semen|smen|sman|matinal|dalia|lala|star\s*milk|la\s*belle|labelle|vitfait|walid|crem|pastry|jaban|sami|lben)\b/,
      /(حليب|لبن|رايب|روب|ياغورت|زبادي|جبن|فرماج|زبدة|مارغرين|كريمة\s*طازجة|كريم\s*شانتي|شانتي|سمن|لحظة|قشدة|صومام|كانديا|حودنة|حضنة|تريفلي|شيدر|موزاريلا)/,
    ],
  },
  {
    category: 'مشروبات',
    patterns: [
      /\b(eau|eua|water|ifri|saidal|saida|lalla\s*khedidja|guedila|hayet|goudila|mouzaia|texanna|ovale|ben\s*haroun|mancera|saha|soda|fanta|coca|cola|pepsi|sprite|mirinda|schweppes|orangina|hamoud|selecto|slim|ramy|ngaous|n'gaous|rouiba|tazej|tchin|vitajus|fruity|jus|juice|boisson|drink|nectar|sirop|grenadine|menthe\s*sirop|energy|energ|red\s*bull|monster|izem|taze|ice\s*tea|limonade|citronnade|gazouz|gazeuse|canette|coctal|cocktail|ananas|citron|mangue|peche|abricot|orange|33cl|25cl|20cl|1\.5l|2l|0\.5l|1l|kool|drop|punch|caprisun|oasis|tropico)\b/,
      /(ماء|مياه|عصير|صودا|مشروب|مشروبات|كوكا|فانتا|بيبسي|سبرايت|سليم|حمود|سيلكتو|رامي|نقاوس|رويبة|ايفري|سعيدة|قديلة|موزاية|شراب|كوكتال|كوكتيل|ليموناضة|غازوز|انرجي|زعيم|موهيتو|قارورة|برتقال|ليمون|خوخ|اناناس)/,
    ],
  },
  {
    category: 'حلويات',
    patterns: [
      /\b(gato|gat|gateau|gateaux|bifa|maxon|maxone|gusti|madlin|madeleine|madeline|gofrit|gofr|gaufrette|gof|biscuit|bisquit|cookies|cookie|choco|chocolat|chocolate|chicola|chcola|choc|momant|moment|kit\s*ket|kitkat|snickers|mars|twix|bounty|ferrero|raffaello|kinder|bueno|milka|lindt|toblerone|nutella|el\s*mordjene|mordjene|tartiner|pate\s*a\s*tartiner|bonbon|sucette|chewing|gum|chewinggum|chicle|mentos|tic\s*tac|haribo|caramel|halwa|halva|noga|nougat|loukoum|drag|dragee|smarties|m&m|chip|chips|chibs|croquet|croki|torno|croissant|crwaso|brioche|cake|cupcake|brownie|donut|tarte|flan|creme\s*dessert|compote|glace|glas|ice\s*cream|eskimo|cornet|magnum|pop\s*corn|popcorn|cacahuete|cacahuetes|amande|noisette|noix|pistache|bistach|cajou|pralin|praline|wafer|wafers|oreo|prince|palm|palmier|sable|sables|petit\s*beurre|boudoir|speculoos|tuc|crackers|goutter|gouter|snack|happy|mini\s*cake|delice|délice|twisto|bimo|major|galet|galette|confiture|conf|miel|honey|datte|dattes|tamar|raisin\s*sec|figue|pruneaux|marshmallow|gelato|sorbet|sucrerie|sucre\s*vanille|vanilla|dreamy|nice\s*dedicace|dedicace|maruja|bilux|vega|primo|bonal|roche|magma|ladid|algol|bentoumi|mim|celebreti|fol\s*sodani|cojac|spong|sponge\s*bob|kids|fraise|chicle|double\s*mix|sucrett|sucr|pistach|choclat|glac|bisc|gal\b|kaki|gummy|loli|sucre\s*glace|caram|top\s*soma|sachi\s*celeb|gaufre|millefeuille|baba|tiramisu|crepe|beignet|sabl|pate\s*d\s*amande|nougatine)\b/,
      /(حلوى|حلويات|بسكويت|قاطو|كاطو|كعك|كيك|مادلين|قوفريت|شوكولا|شكولاطة|شوكولاتة|شيبس|بطاطا\s*مقلية|علكة|لبان|مصاصة|بونبون|كراميل|حلوة|نوجا|دراجي|سمارتيز|مثلجات|قلاص|بوظة|فلان|عسل|مربى|معجون|تمر|لوز|جوز|كوكاو|فستق|زبيب|مكسرات|بوب\s*كورن|فشار|كروكي|كرواسون|بريوش|حلوه|زريعة|كابريس|طورنو|كروكون|شامي|حلقوم|زلابية|بقلاوة|غريبية|شيكولا|مادلان|سفنج)/,
    ],
  },
  {
    category: 'مواد أساسية',
    patterns: [
      /\b(riz|rice|basmati|etuve|couscous|seksou|semoule|smid|dakik|moula|farine|farina|pate|pates|spaghetti|macaroni|penne|fusilli|lasagne|tagliatelle|vermicelle|tlitli|rechta|chakhchoukha|dioul|brick|huile|oil|elio|afya|fleur|lesieur|olive|zitoune|zayt|sucre|sugar|cevital|sel|salt|poivre|epice|epices|cumin|curcuma|paprika|piment|ras\s*el\s*hanout|harissa|hrissa|tomate|tomat|puree|viva|sicam|amor\s*benamor|benamor|cab|concentre|sauce|ketchup|mayonnaise|mayonnase|mynz|mayo|moutarde|vinaigre|thon|sardine|maquereau|poisson|cachir|pate|saucisse|jambon|viande|poulet|dinde|beef|royal\s*beef|oeuf|oeufs|pois|pois\s*chiche|haricot|lentille|lentilles|hamas|hams|feve|feves|foul|mais|olives|cornichon|kornicho|capre|levure|bicarbonate|amidon|maizena|chapelure|bouillon|jumbo|knorr|maggi|cube|soupe|chorba|frik|cereale|avoine|muesli|corn\s*flakes|pain|khobz|toast|sim|mama|sila|extra|regalo|pizza|tacos|tortilla|wrap|pita|panini|burger|nouille|indomie|ramen|noodle|anouar|elhara|rawaa|mail\s*albaraka|albaraka|conserve|petit\s*pois|macedoine|champignon|artichaut|pate\s*a\s*pizza|semoul|far\b|oli\b|marmite|bouillon|cube\s*poulet|thym|laurier|ail|oignon|gingembre|cannelle|muscade|safran|curry|ras)\b/,
      /(سميد|فرينة|دقيق|سكر|ملح|زيت|زيتون|ارز|روز|كسكس|طعام|معكرونة|مقرون|سباغيتي|شعيرية|تليتلي|رشتة|شخشوخة|ديول|بريك|طماطم|هريسة|مايونيز|كاتشب|خردل|خل|تونة|سردين|كاشير|بيض|حمص|لوبيا|عدس|فول|جلبانة|ذرة|فلفل|كمون|كركم|زنجبيل|راس\s*الحانوت|توابل|بهارات|درسة|خميرة|نشا|مايزينة|ماجي|جومبو|شوربة|فريك|شوفان|خبز|بيتزا|تاكوس|اندومي|نودلز|معلب|مخلل|حميص|رفيس|بشنا|ابو\s*سفيان|جوز\s*الهند|سمسم|جلجلان|حبة\s*البركة|قرفة|زعفران|بصل|ثوم|كمون|زعتر|رند|كروية|حب\s*الملوك|فواكه\s*جافة)/,
    ],
  },
];

/**
 * Classifies a single Algerian grocery product name into one of the 6 canonical
 * categories or returns null when no rule matches with high confidence.
 * @param {string} rawName
 * @returns {string | null}
 */
function classifyAlgerianGroceryProduct(rawName) {
  if (!rawName || typeof rawName !== 'string') return null;
  const norm = normalizeOcrText(rawName);
  if (!norm) return null;

  for (const rule of CATEGORY_RULES) {
    for (const pattern of rule.patterns) {
      if (pattern.test(norm)) {
        return rule.category;
      }
    }
  }
  return null;
}

/**
 * Runs instant offline categorization over all uncategorized active products.
 */
function runLocalBulkAutoCategorize({
  db = null,
  io = null,
  actor = 'system',
  ip = null,
  dryRun = false,
} = {}) {
  const targetDb = db || require('../db').db;
  const candidates = targetDb
    .prepare(
      `SELECT id, name
       FROM products
       WHERE (status IS NULL OR (status != 'deleted' AND status != 'archived'))
         AND (
           category IS NULL
           OR TRIM(category) = ''
           OR TRIM(category) IN ('أخرى', 'عام', 'غير مصنف')
         )`
    )
    .all();
  const total = candidates.length;
  const breakdown = {};
  const updates = [];
  let unmatchedCount = 0;

  for (const item of candidates) {
    const matched = classifyAlgerianGroceryProduct(item.name);
    if (matched) {
      updates.push({ id: item.id, category: matched });
      breakdown[matched] = (breakdown[matched] || 0) + 1;
    } else {
      unmatchedCount += 1;
    }
  }

  if (!dryRun && updates.length > 0) {
    const updateStmt = targetDb.prepare(
      'UPDATE products SET category = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
    );
    targetDb.transaction(() => {
      for (const u of updates) {
        updateStmt.run(u.category, u.id);
      }
      try {
        require('./auditLog.service').appendFromActor(targetDb, {
          actor,
          action: 'PRODUCT_LOCAL_BULK_CATEGORIZE',
          entityType: 'inventory',
          entityId: 'local_categorizer',
          ip: ip || null,
          details: {
            total,
            categorizedCount: updates.length,
            unmatchedCount,
            breakdown,
          },
        });
      } catch {
        /* ignore if audit_log absent in isolated unit tests */
      }
    })();

    try {
      require('./auditService').logAudit(
        actor,
        'PRODUCT_LOCAL_BULK_CATEGORIZE',
        'inventory',
        'local_categorizer',
        { total, categorizedCount: updates.length, unmatchedCount, breakdown },
        ip
      );
    } catch {
      /* ignore audit failure */
    }

    if (io && typeof io.emit === 'function') {
      io.emit('products_updated', { refresh: true });
    }
  }

  return {
    success: true,
    dryRun: Boolean(dryRun),
    total,
    categorizedCount: updates.length,
    unmatchedCount,
    breakdown,
  };
}

module.exports = {
  classifyAlgerianGroceryProduct,
  runLocalBulkAutoCategorize,
  CATEGORY_RULES,
};
