

===== FILE: src/data/translations.ts (776 lines) =====
```typescript
export interface TranslationSchema {
  dir: 'rtl' | 'ltr';
  appTitle: string;
  logout: string;
  searchPlaceholder: string;
  notifications: string;
  admin: string;
  adminRole: string;
  save: string;
  saveSuccess: string;
  cancel: string;
  close: string;
  delete: string;
  edit: string;
  add: string;
  actions: string;
  yes: string;
  no: string;
  currency: string;

  menu: {
    dashboard: string;
    pos: string;
    inventory: string;
    suppliers: string;
    customers: string;
    ocrInvoices: string;
    invoices: string;
    reports: string;
    settings: string;
    treasury: string;
    expenses: string;
    assets: string;
    loans: string;
  };

  pos: {
    title: string;
    cart: string;
    searchProduct: string;
    barcodePlaceholder: string;
    normalPrice: string;
    creditPrice: string;
    returnMode: string;
    emptyCart: string;
    total: string;
    discount: string;
    netTotal: string;
    paidAmount: string;
    changeAmount: string;
    paymentMethod: string;
    cash: string;
    card: string;
    baridiMob: string;
    checkout: string;
    printReceipt: string;
    holdCart: string;
    recallCart: string;
    addToCart: string;
    stockShortage: string;
    categoryAll: string;
    receiptTitle: string;
    receiptHeader: string;
    receiptFooter: string;
  };

  inventory: {
    title: string;
    addProduct: string;
    editProduct: string;
    aiAutofill: string;
    aiAutofillDesc: string;
    aiButton: string;
    productName: string;
    productNamePlaceholder: string;
    barcode: string;
    wholesaleBarcode: string;
    category: string;
    unitType: string;
    unitsPerPack: string;
    buyPrice: string;
    sellPrice: string;
    creditPrice: string;
    wholesalePrice: string;
    semiWholesalePrice: string;
    shopStock: string;
    warehouseStock: string;
    minStock: string;
    linkMargin: string;
    expiryBatches: string;
    batchNo: string;
    expiryDate: string;
    qty: string;
    addBatch: string;
    saveProduct: string;
    lowStock: string;
    outOfStock: string;
    goodStock: string;
    importInvoice: string;
    importInvoiceDesc: string;
    uploadInvoice: string;
    ocrProcessing: string;
    ocrSuccess: string;
    ocrError: string;
    units: {
      piece: string;
      carton: string;
      box: string;
      pack: string;
      kg: string;
      liter: string;
    };
    categories: {
      basics: string;
      dairy: string;
      beverages: string;
      coffeeTea: string;
      sweets: string;
      cleaners: string;
      other: string;
    };
  };

  suppliers: {
    title: string;
    subtitle: string;
    addSupplier: string;
    editSupplier: string;
    supplierName: string;
    phone: string;
    address: string;
    company: string;
    debt: string;
    payDebt: string;
    debtPlaceholder: string;
    supplyHistory: string;
    activeSuppliers: string;
    totalDebt: string;
    recentTransactions: string;
  };

  customers: {
    title: string;
    subtitle: string;
    addCustomer: string;
    editCustomer: string;
    customerName: string;
    phone: string;
    address: string;
    debt: string;
    payDebt: string;
    debtLimit: string;
    purchaseHistory: string;
    activeCustomers: string;
    totalDebt: string;
    loyaltyPoints: string;
  };

  reports: {
    title: string;
    subtitle: string;
    today: string;
    week: string;
    month: string;
    year: string;
    zReport: string;
    salesVolume: string;
    netProfit: string;
    registeredDebt: string;
    wastageValue: string;
    overviewTab: string;
    salesTab: string;
    inventoryTab: string;
    shiftsTab: string;
    salesDistribution: string;
    categorySales: string;
    topProducts: string;
    rank: string;
    productName: string;
    category: string;
    unitsSold: string;
    revenue: string;
    stockStatus: string;
    inventoryValuation: string;
    purchaseValue: string;
    expectedSalesValue: string;
    shiftLogs: string;
    cashier: string;
    shiftDuration: string;
    expectedCash: string;
    actualCash: string;
    discrepancy: string;
    status: string;
    exportPdf: string;
    exportPcCompta: string;
  };

  settings: {
    title: string;
    subtitle: string;
    saveAll: string;
    storeTab: string;
    printersTab: string;
    usersTab: string;
    backupTab: string;
    aiTab: string;
    storeName: string;
    storePhone: string;
    storeAddress: string;
    nif: string;
    rc: string;
    nis: string;
    receiptFooter: string;
    tvaRates: string;
    standardTva: string;
    reducedTva: string;
    plasticBagTax: string;
    applyTimbre: string;
    roundingRule: string;
    roundToDinar: string;
    floorToDinar: string;
    ceilToDinar: string;
    noRounding: string;
    printerSettings: string;
    receiptPrinter: string;
    labelPrinter: string;
    autoPrint: string;
    printTestLabel: string;
    userRoles: string;
    roleName: string;
    canDiscount: string;
    canVoid: string;
    canAddProduct: string;
    canEditSettings: string;
    backupTitle: string;
    backupDesc: string;
    backupButton: string;
    restoreButton: string;
    resetSystem: string;
    resetSystemDesc: string;
    resetSystemButton: string;
    geminiTitle: string;
    geminiDesc: string;
    geminiKey: string;
    geminiModel: string;
    geminiTemp: string;
    geminiPrompt: string;
    trainingMode: string;
    trainingModeDesc: string;
  };
}

export const translations: Record<'ar' | 'fr', TranslationSchema> = {
  ar: {
    dir: 'rtl',
    appTitle: 'يونس نقطة بيع',
    logout: 'خروج',
    searchPlaceholder: 'بحث سريع (الفواتير، المنتجات، الزبائن)...',
    notifications: 'التنبيهات',
    admin: 'يونس م.',
    adminRole: 'مدير النظام',
    save: 'حفظ والتعديل',
    saveSuccess: 'تم الحفظ والتحديث بنجاح!',
    cancel: 'إلغاء',
    close: 'إغلاق',
    delete: 'حذف',
    edit: 'تعديل',
    add: 'إضافة',
    actions: 'الإجراءات',
    yes: 'نعم',
    no: 'لا',
    currency: 'دج',

    menu: {
      dashboard: 'الرئيسية',
      pos: 'نقطة البيع',
      inventory: 'المخزون الذكي',
      suppliers: 'الموردين والمشتريات',
      customers: 'الزبائن (الكريدي)',
      ocrInvoices: 'معالجة فواتير OCR',
      invoices: 'الفواتير',
      reports: 'التقارير',
      settings: 'الإعدادات',
      treasury: 'الخزينة والأموال',
      expenses: 'المصاريف',
      assets: 'الأصول الثابتة',
      loans: 'السلف والقروض',
    },

    pos: {
      title: 'نقطة البيع والمبيعات المباشرة',
      cart: 'سلة المشتريات والطلبات',
      searchProduct: 'بحث عن منتج بالاسم أو الباركود...',
      barcodePlaceholder: 'امسح باركود المنتج لدمجه فورياً...',
      normalPrice: 'سعر عادي',
      creditPrice: 'سعر كريدي',
      returnMode: 'وضع الإرجاع النشط 🔄',
      emptyCart: 'السلة فارغة حالياً. قم بإضافة بعض المنتجات للبدء.',
      total: 'المجموع الإجمالي',
      discount: 'التخفيض المالي',
      netTotal: 'المبلغ الصافي للدفع',
      paidAmount: 'المبلغ المدفوع (الزبون)',
      changeAmount: 'المبلغ المتبقي (الصرف)',
      paymentMethod: 'طريقة الدفع والتسديد',
      cash: 'نقداً (Cash)',
      card: 'بطاقة بنكية (CIB)',
      baridiMob: 'بريدي موب (BaridiMob)',
      checkout: 'تأكيد ودفع الفاتورة',
      printReceipt: 'طباعة الإيصال الحراري',
      holdCart: 'تعليق السلة المؤقت',
      recallCart: 'استدعاء السلة المعلقة',
      addToCart: 'إضافة للسلة',
      stockShortage: 'تنبيه: الكمية المتاحة في المخزن غير كافية!',
      categoryAll: 'كل الفئات',
      receiptTitle: 'إيصال مبيعات سوبرماركت يونس',
      receiptHeader: 'حي 5 جويلية، باب الزوار، الجزائر\nهاتف: 0550112233',
      receiptFooter: 'شكراً لزيارتكم!\nالبضاعة المباعة لا ترد ولا تستبدل بعد 3 أيام.',
    },

    inventory: {
      title: 'إدارة المخزن والمستودع الذكي',
      addProduct: 'إضافة منتج جديد يدوياً',
      editProduct: 'تعديل بيانات المنتج',
      aiAutofill: 'المساعد الذكي للصور والتصنيف آلياً 🤖',
      aiAutofillDesc:
        'اكتب اسم المنتج باللغة العربية أو الفرنسية ثم اضغط زر "جلب ذكي" ليقوم الذكاء الاصطناعي بتصنيف المنتج واختيار صورة مناسبة له فوراً!',
      aiButton: '🤖 جلب وتعبئة ذكية',
      productName: 'اسم المنتج التجاري',
      productNamePlaceholder: 'مثال: حليب لوموند، ياغورت صومام، قهوة فاكتو...',
      barcode: 'باركود التجزئة (القطعة)',
      wholesaleBarcode: 'باركود الجملة (العلبة/العلون)',
      category: 'فئة وتصنيف المنتج',
      unitType: 'وحدة البيع والقياس',
      unitsPerPack: 'عدد الوحدات داخل العبوة للجملة',
      buyPrice: 'سعر الشراء للوحدة (دج)',
      sellPrice: 'سعر بيع التجزئة العادي (دج)',
      creditPrice: 'سعر البيع بالكريدي للزبائن (دج)',
      wholesalePrice: 'سعر بيع الجملة (دج)',
      semiWholesalePrice: 'سعر بيع شبه الجملة (دج)',
      shopStock: 'كمية الرفوف بالمحل (القطع)',
      warehouseStock: 'كمية المخزن/المستودع الرئيسي',
      minStock: 'حد الطلب الأدنى للتنبيه بالمحل',
      linkMargin: 'ربط هامش الربح تلقائياً عند تغيير سعر الشراء',
      expiryBatches: 'دفعات تاريخ الصلاحية الفعالة (Batches)',
      batchNo: 'رقم الدفعة',
      expiryDate: 'تاريخ انتهاء الصلاحية',
      qty: 'الكمية بالدفعة',
      addBatch: 'إضافة دفعة صلاحية جديدة',
      saveProduct: 'حفظ وإضافة المنتج للمخزن',
      lowStock: 'مخزون منخفض',
      outOfStock: 'نفذ من المخزن',
      goodStock: 'حالة ممتازة',
      importInvoice: 'تغذية المخزن عبر فواتير الموردين بالذكاء الاصطناعي 📁',
      importInvoiceDesc:
        'ارفع صورة الفاتورة المكتوبة بالفرنسية أو العربية، وسيقوم المساعد بقراءتها، وتحديث الكميات آلياً أو إنشاء منتجات جديدة بأسعار الشراء المحدثة.',
      uploadInvoice: 'رفع صورة الفاتورة والبدء في التحليل الذكي',
      ocrProcessing: 'جاري تحليل وفحص الفاتورة بالذكاء الاصطناعي...',
      ocrSuccess: 'تم فحص الفاتورة بنجاح وتحديث المخزن بالكميات الجديدة!',
      ocrError: 'حدث خطأ أثناء فحص الفاتورة. يرجى إدخال البيانات يدوياً.',
      units: {
        piece: 'قطعة (Piece)',
        carton: 'علبة كرتون (Carton)',
        box: 'صندوق (Box)',
        pack: 'رزمة (Pack)',
        kg: 'كيلوغرام (Kg)',
        liter: 'لتر (Liter)',
      },
      categories: {
        basics: 'مواد أساسية',
        dairy: 'ألبان وأجبان',
        beverages: 'مشروبات وعصائر',
        coffeeTea: 'قهوة وشاي',
        sweets: 'حلويات وبسكويت',
        cleaners: 'منظفات ومواد تنظيف',
        other: 'أخرى / تصنيف عام',
      },
    },

    suppliers: {
      title: 'إدارة شبكة الموردين وحساب التوريد',
      subtitle: 'تتبع ديون الموردين، وإصدار أوامر توريد المنتجات، وتدقيق حسابات البضاعة المستلمة',
      addSupplier: 'إضافة مورد جديد للنظام',
      editSupplier: 'تعديل بيانات المورد',
      supplierName: 'اسم المورد أو الشركة الموزعة',
      phone: 'رقم الهاتف المتنقل',
      address: 'العنوان أو مقر الشركة',
      company: 'الشركة / العلامة التجارية للمورد',
      debt: 'إجمالي الدين المستحق للمورد (دج)',
      payDebt: 'تسديد دفعة من الدين المالي',
      debtPlaceholder: 'أدخل المبلغ المراد دفعه...',
      supplyHistory: 'سجل الفواتير والتوريد المستلمة من المورد',
      activeSuppliers: 'الموردون النشطون بالنظام',
      totalDebt: 'إجمالي الكريدي المستحق للموردين',
      recentTransactions: 'آخر حركات التوريد والصرف المستلمة',
    },

    customers: {
      title: 'إدارة حسابات الزبائن والولاء الكلي',
      subtitle: 'متابعة حساب الكريدي للزبائن، وتخصيص نقاط الولاء والتخفيضات الخاصة',
      addCustomer: 'إضافة زبون جديد للنظام',
      editCustomer: 'تعديل بيانات الزبون',
      customerName: 'اسم الزبون الكامل',
      phone: 'رقم هاتف الزبون',
      address: 'العنوان السكني للزبون',
      debt: 'رصيد الكريدي المستحق للزبون (دج)',
      payDebt: 'دفع رصيد من الكريدي المستحق',
      debtLimit: 'سقف الكريدي المسموح به لهذا الزبون',
      purchaseHistory: 'سجل الفواتير والمشتريات السابقة للزبون',
      activeCustomers: 'الزبائن المسجلون بالنظام',
      totalDebt: 'إجمالي الكريدي المستحق على الزبائن للتحصيل',
      loyaltyPoints: 'مجموع نقاط الولاء المجمعة',
    },

    reports: {
      title: 'التقارير المالية والتحليل المالي المباشر',
      subtitle:
        'كشف حساب الصندوق المالي، رصد الأرباح والخسائر، تتبع أداء الموظفين وتحميل بيانات الضرائب',
      today: 'اليوم',
      week: 'الأسبوع',
      month: 'الشهر',
      year: 'السنة',
      zReport: 'إغلاق الصندوق (Z-Report)',
      salesVolume: 'حجم المبيعات الإجمالي',
      netProfit: 'الربح الصافي الفعلي',
      registeredDebt: 'الديون المسجلة للتحصيل',
      wastageValue: 'قيمة التوالف والاستبعادات',
      overviewTab: 'التحليل المالي المباشر (Overview)',
      salesTab: 'حركة المبيعات والمنتجات الأكثر طلباً',
      inventoryTab: 'تقييم قيمة المخزن الإجمالية',
      shiftsTab: 'تقرير الورديات ومطابقة الصندوق (Cashier Shifts)',
      salesDistribution: 'توزيع المبيعات على ساعات الذروة اليومية',
      categorySales: 'تحليل مبيعات الفئات الرئيسية',
      topProducts: 'المنتجات الأكثر مبيعاً ورواجاً',
      rank: 'الرتبة',
      productName: 'اسم المنتج',
      category: 'التصنيف',
      unitsSold: 'عدد الوحدات المباعة',
      revenue: 'العائد المالي الإجمالي',
      stockStatus: 'الحالة بالمخزن',
      inventoryValuation: 'كشف تقييم قيمة المخزن الشامل (Inventory Valuation)',
      purchaseValue: 'قيمة المخزن الإجمالية (سعر الشراء)',
      expectedSalesValue: 'العائد المتوقع عند البيع بالكامل',
      shiftLogs: 'سجل تسويات الصناديق والورديات اليومية (Cashier Activity)',
      cashier: 'الكاشير المسؤول',
      shiftDuration: 'بداية / نهاية الدوام',
      expectedCash: 'الرصيد المالي المقدر بالنظام',
      actualCash: 'النقود الفعلية بالصندوق',
      discrepancy: 'الفارق والتسوية',
      status: 'الحالة والأمان',
      exportPdf: 'تصدير الكشف المالي PDF',
      exportPcCompta: 'تصدير لبرنامج PCCompta الجزائري',
    },

    settings: {
      title: 'إعدادات النظام الشاملة والتهيئة',
      subtitle:
        'تهيئة هوية المتجر بالفاتورة، تعيين صلاحيات الموظفين، ربط طابعات الإيصالات والباركود، وإعداد Gemini AI OCR',
      saveAll: 'حفظ جميع التغييرات',
      storeTab: 'هوية المتجر والفاتورة',
      printersTab: 'الطابعات والأجهزة الملحقة',
      usersTab: 'أدوار وصلاحيات الموظفين',
      backupTab: 'النسخ الاحتياطي والصيانة',
      aiTab: 'إعدادات الذكاء الاصطناعي (AI)',
      storeName: 'اسم السوبر ماركت التجاري',
      storePhone: 'رقم هاتف الاتصال',
      storeAddress: 'العنوان الجغرافي الكامل',
      nif: 'رقم التعريف الجبائي (NIF)',
      rc: 'رقم السجل التجاري (RC)',
      nis: 'رقم التعريف الإحصائي (NIS)',
      receiptFooter: 'تذييل الفاتورة ورسالة الشكر والضمان',
      tvaRates: 'نسب الضرائب والرسوم الجزائرية القانونية',
      standardTva: 'نسبة ضريبة القيمة المضافة العامة (TVA)',
      reducedTva: 'نسبة ضريبة القيمة المضافة المخفضة',
      plasticBagTax: 'رسم الأكياس البلاستيكية (دينار)',
      applyTimbre: 'تطبيق رسم الطابع المالي (Timbre)',
      roundingRule: 'قاعدة جبر الكسور النقدية وتدوير الأرقام',
      roundToDinar: 'تدوير لأقرب دينار (موصى به)',
      floorToDinar: 'تنزيل للرقم الصحيح (Floor)',
      ceilToDinar: 'تصعيد للرقم الصحيح (Ceil)',
      noRounding: 'عدم تدوير الكسور والقرش',
      printerSettings: 'إعداد طابعات الإيصالات ومسح الباركود',
      receiptPrinter: 'طابعة التذاكر (Receipt Printer)',
      labelPrinter: 'طابعة ملصقات الرفوف (Label Printer)',
      autoPrint: 'طباعة الإيصال آلياً عند انتهاء البيع',
      printTestLabel: 'طباعة ملصق تجريبي (Test Page)',
      userRoles: 'صلاحيات الموظفين والأدوار (Access Control)',
      roleName: 'الدور الوظيفي',
      canDiscount: 'إمكانية منح تخفيض (Discount)',
      canVoid: 'إلغاء أو تعديل الفواتير الصادرة',
      canAddProduct: 'إدخال / تعديل أسعار المخزون',
      canEditSettings: 'تعديل الإعدادات العامة للمتجر',
      backupTitle: 'صيانة النظام وقواعد البيانات والنسخ',
      backupDesc:
        'قم بتحميل نسخة كاملة ومحدثة من قاعدة البيانات الخاصة بك الآن وحفظها على قرص خارجي لحماية البيانات من التلف.',
      backupButton: 'توليد نسخة احتياطية فورية',
      restoreButton: 'استعادة نسخة قديمة (Restore)',
      resetSystem: 'حذف بيانات تدريبية وتصفير المبيعات',
      resetSystemDesc:
        'تصفير المبيعات والدين والبيانات الوهمية لتجهيز النظام للافتتاح الفعلي وتصفير الصناديق.',
      resetSystemButton: 'تصفير وتطهير النظام للافتتاح',
      geminiTitle: 'إعدادات دمج الذكاء الاصطناعي (Gemini AI OCR)',
      geminiDesc:
        'تهيئة محرك قراءة وتحليل فواتير الموردين الجزائريين آلياً عبر الكاميرا أو رفع الصور المكتوبة بالعربية والفرنسية.',
      geminiKey: 'Gemini API Key (مفتاح الربط)',
      geminiModel: 'نموذج الذكاء الاصطناعي (Model)',
      geminiTemp: 'حرية التحليل (Temperature)',
      geminiPrompt: 'تعليمات النظام الافتراضية لقراءة الفواتير (System Prompt)',
      trainingMode: 'وضع التدريب لكاشيرات',
      trainingModeDesc:
        'عند تفعيله، لن يتم حفظ الفواتير في المبيعات الحقيقية، لتسهيل تدريب الموظفين الجدد بدون تخريب الحسابات.',
    },
  },
  fr: {
    dir: 'ltr',
    appTitle: 'Younes POS',
    logout: 'Déconnexion',
    searchPlaceholder: 'Recherche rapide (Factures, Produits, Clients)...',
    notifications: 'Notifications',
    admin: 'Younes M.',
    adminRole: 'Administrateur',
    save: 'Enregistrer les modifications',
    saveSuccess: 'Enregistré avec succès !',
    cancel: 'Annuler',
    close: 'Fermer',
    delete: 'Supprimer',
    edit: 'Modifier',
    add: 'Ajouter',
    actions: 'Actions',
    yes: 'Oui',
    no: 'Non',
    currency: 'DA',

    menu: {
      dashboard: 'Accueil',
      pos: 'Point de Vente (POS)',
      inventory: 'Stock Intelligent',
      suppliers: 'Fournisseurs & Achats',
      customers: 'Clients (Crédit)',
      ocrInvoices: 'Factures OCR',
      invoices: 'Factures',
      reports: 'Rapports',
      settings: 'Paramètres',
      treasury: 'Trésorerie',
      expenses: 'Dépenses',
      assets: 'Immobilisations',
      loans: 'Prêts et Avances',
    },

    pos: {
      title: 'Caisse & Vente Directe',
      cart: 'Panier & Commandes',
      searchProduct: 'Rechercher un produit par nom ou code-barres...',
      barcodePlaceholder: 'Scanner le code-barres pour ajouter immédiatement...',
      normalPrice: 'Prix Normal',
      creditPrice: 'Prix Crédit',
      returnMode: 'Mode Retour Actif 🔄',
      emptyCart: 'Le panier est vide. Ajoutez des produits pour commencer.',
      total: 'Total Général',
      discount: 'Remise',
      netTotal: 'Net à Payer',
      paidAmount: 'Montant Payé (Client)',
      changeAmount: 'Reste (Rendu)',
      paymentMethod: 'Mode de Règlement',
      cash: 'Espèces (Cash)',
      card: 'Carte Bancaire (CIB)',
      baridiMob: 'BaridiMob',
      checkout: 'Valider et Payer la Facture',
      printReceipt: 'Imprimer Ticket Thermique',
      holdCart: 'Mettre en Attente',
      recallCart: 'Rappeler Ticket en Attente',
      addToCart: 'Ajouter au panier',
      stockShortage: 'Attention: Quantité disponible en stock insuffisante !',
      categoryAll: 'Toutes les catégories',
      receiptTitle: 'Ticket Supermarché Younes',
      receiptHeader: 'Cité 5 Juillet, Bab Ezzouar, Alger\nTél: 0550112233',
      receiptFooter:
        'Merci pour votre visite !\nLes marchandises vendues ne sont ni reprises ni échangées après 3 jours.',
    },

    inventory: {
      title: 'Gestion de Stock & Dépôt Intelligent',
      addProduct: 'Ajouter un nouveau produit manuellement',
      editProduct: 'Modifier les détails du produit',
      aiAutofill: 'Remplissage Automatique par IA 🤖',
      aiAutofillDesc:
        'Saisissez le nom du produit en Arabe ou en Français, puis cliquez sur "Remplissage IA" pour que l\'IA détecte automatiquement la catégorie et sélectionne une image appropriée !',
      aiButton: '🤖 Remplissage IA',
      productName: 'Nom Commercial du Produit',
      productNamePlaceholder: 'Ex: Lait Monde, Yaourt Soummam, Café Facto...',
      barcode: 'Code-barres Détail (Pièce)',
      wholesaleBarcode: 'Code-barres Gros (Pack/Carton)',
      category: 'Catégorie de Produit',
      unitType: 'Unité de Vente/Mesure',
      unitsPerPack: 'Unités par Carton/Colis (Gros)',
      buyPrice: "Prix d'Achat Unitaire (DA)",
      sellPrice: 'Prix de Vente Détail (DA)',
      creditPrice: 'Prix de Vente Crédit (DA)',
      wholesalePrice: 'Prix de Vente de Gros (DA)',
      semiWholesalePrice: 'Prix de Vente Semi-Gros (DA)',
      shopStock: 'Stock Rayon (Pièces)',
      warehouseStock: 'Stock Dépôt / Réserve',
      minStock: 'Stock Minimum Alerte Rayon',
      linkMargin: "Lier la marge bénéficiaire lors du changement de prix d'achat",
      expiryBatches: 'Lots et Dates de Péremption (Batches)',
      batchNo: 'N° de Lot',
      expiryDate: "Date d'Expiration",
      qty: 'Quantité par Lot',
      addBatch: 'Ajouter un Lot de Péremption',
      saveProduct: 'Enregistrer le Produit dans le Stock',
      lowStock: 'Stock Faible',
      outOfStock: 'Rupture de Stock',
      goodStock: 'Stock OK',
      importInvoice: 'Importation de Facture Fournisseur par IA 📁',
      importInvoiceDesc:
        "Téléchargez une photo de la facture (en français ou en arabe), l'IA l'analysera et mettra à jour automatiquement les stocks et les prix d'achat.",
      uploadInvoice: "Uploader la facture et démarrer l'analyse IA",
      ocrProcessing: "Analyse et traitement de la facture par l'IA en cours...",
      ocrSuccess: 'Facture analysée avec succès et stocks mis à jour !',
      ocrError: "Erreur lors de l'analyse de la facture. Veuillez saisir manuellement.",
      units: {
        piece: 'Pièce',
        carton: 'Carton',
        box: 'Boîte',
        pack: 'Pack',
        kg: 'Kilogramme (Kg)',
        liter: 'Litre',
      },
      categories: {
        basics: 'Produits de Base',
        dairy: 'Produits Laitiers & Fromages',
        beverages: 'Boissons & Jus',
        coffeeTea: 'Café & Thé',
        sweets: 'Confiseries & Biscuits',
        cleaners: 'Détergents & Nettoyage',
        other: 'Autre / Divers',
      },
    },

    suppliers: {
      title: 'Gestion du Réseau des Fournisseurs',
      subtitle:
        'Suivez les dettes fournisseurs, gérez les bons de commande et contrôlez la marchandise reçue',
      addSupplier: 'Ajouter un Nouveau Fournisseur',
      editSupplier: 'Modifier le Fournisseur',
      supplierName: 'Nom du Fournisseur / Entreprise',
      phone: 'Numéro de Téléphone',
      address: 'Adresse / Siège Social',
      company: 'Société / Marque distribuée',
      debt: 'Total Dettes Fournisseur (DA)',
      payDebt: 'Régler une partie de la Dette',
      debtPlaceholder: 'Saisir le montant à payer...',
      supplyHistory: 'Historique des Factures et Livraisons reçues',
      activeSuppliers: 'Fournisseurs Actifs',
      totalDebt: 'Total des Dettes Fournisseurs',
      recentTransactions: 'Dernières transactions de livraison',
    },

    customers: {
      title: 'Gestion des Comptes Clients & Fidélité',
      subtitle:
        'Suivez le crédit de vos clients, attribuez des points de fidélité et gérez les remises',
      addCustomer: 'Ajouter un Nouveau Client',
      editCustomer: 'Modifier le Client',
      customerName: 'Nom Complet du Client',
      phone: 'Numéro de Téléphone',
      address: 'Adresse de Résidence',
      debt: 'Solde Crédit Actif (DA)',
      payDebt: 'Rembourser une partie du Crédit',
      debtLimit: 'Plafond de Crédit Autorisé',
      purchaseHistory: 'Historique des Achats & Tickets du Client',
      activeCustomers: 'Clients Enregistrés',
      totalDebt: 'Total Crédit Clients à Recouvrer',
      loyaltyPoints: 'Total des Points de Fidélité',
    },

    reports: {
      title: 'Rapports Financiers & Analyses Directes',
      subtitle:
        'Suivi de la caisse, des bénéfices et pertes, performance du personnel et documents fiscaux',
      today: "Aujourd'hui",
      week: 'Cette Semaine',
      month: 'Ce Mois',
      year: 'Cette Année',
      zReport: 'Fermer la Caisse (Z-Report)',
      salesVolume: 'Volume Global des Ventes',
      netProfit: 'Bénéfice Net Réel',
      registeredDebt: 'Dettes Enregistrées (Crédits)',
      wastageValue: 'Valeur de la Casse & Pertes',
      overviewTab: 'Analyse Financière Directe (Overview)',
      salesTab: 'Performance des Ventes & Produits Populaires',
      inventoryTab: 'Valorisation Globale du Stock',
      shiftsTab: 'Rapport des Shifts & Clôtures Caissier',
      salesDistribution: 'Distribution des Ventes par Heures de Pointe',
      categorySales: 'Analyse des Ventes par Catégorie',
      topProducts: 'Produits les Plus Vendus',
      rank: 'Rang',
      productName: 'Nom du Produit',
      category: 'Catégorie',
      unitsSold: 'Unités Vendues',
      revenue: "Chiffre d'Affaires Global",
      stockStatus: 'Statut du Stock',
      inventoryValuation: 'Valorisation Globale du Stock (Bilan de Stock)',
      purchaseValue: "Valeur du Stock (Prix d'Achat)",
      expectedSalesValue: 'Revenu Vente Estimé (Prix Vente)',
      shiftLogs: 'Journal des Clôtures de Caisses Quotidiennes',
      cashier: 'Caissier Responsable',
      shiftDuration: 'Horaire Shift (Début / Fin)',
      expectedCash: 'Solde Théorique (Système)',
      actualCash: 'Espèces Réelles dans la Caisse',
      discrepancy: 'Écart & Ajustement',
      status: 'Statut de Sécurité',
      exportPdf: 'Exporter le Rapport Financier PDF',
      exportPcCompta: 'Exporter pour PCCompta (Algérie)',
    },

    settings: {
      title: 'Paramètres Généraux du Système',
      subtitle:
        "Configurez les tickets, les droits d'accès, l'imprimante thermique et la clé Gemini AI OCR",
      saveAll: 'Enregistrer tous les paramètres',
      storeTab: 'Identité de la Boutique & Tickets',
      printersTab: 'Imprimantes & Périphériques',
      usersTab: 'Rôles & Permissions du Personnel',
      backupTab: 'Sauvegarde & Maintenance',
      aiTab: 'Paramètres Intelligence Artificielle (AI)',
      storeName: 'Nom du Supermarché',
      storePhone: 'Numéro de Téléphone',
      storeAddress: 'Adresse Complète',
      nif: "Numéro d'Identification Fiscal (NIF)",
      rc: 'Registre du Commerce (RC)',
      nis: "Numéro d'Identification Statistique (NIS)",
      receiptFooter: 'Message de Bas de Ticket (Pied de page)',
      tvaRates: 'Taux de Taxes & Droits de Timbre (Algérie)',
      standardTva: 'Taux TVA Standard (Standard)',
      reducedTva: 'Taux TVA Réduit (Réduit)',
      plasticBagTax: 'Taxe Sachet Plastique (DA)',
      applyTimbre: 'Appliquer le droit de Timbre Fiscal',
      roundingRule: "Règle d'Arrondi des Fractions et Centimes",
      roundToDinar: 'Arrondir au Dinar le plus proche (Conseillé)',
      floorToDinar: "Arrondir à l'inférieur (Floor)",
      ceilToDinar: 'Arrondir au supérieur (Ceil)',
      noRounding: "Pas d'Arrondi (Garder décimales)",
      printerSettings: 'Configuration des imprimantes tickets et étiquettes',
      receiptPrinter: 'Imprimante Tickets (Receipt Printer)',
      labelPrinter: 'Imprimante Étiquettes Rayon',
      autoPrint: 'Impression automatique du ticket après validation',
      printTestLabel: 'Imprimer une étiquette de test',
      userRoles: "Permissions & Contrôle d'Accès des Rôles (ACL)",
      roleName: 'Rôle Utilisateur',
      canDiscount: 'Autoriser les remises clients (Discount)',
      canVoid: "Autoriser l'annulation de tickets validés",
      canAddProduct: 'Autoriser la modification des prix de stock',
      canEditSettings: 'Autoriser la modification des paramètres généraux',
      backupTitle: 'Maintenance du Système & Base de Données',
      backupDesc:
        'Téléchargez une sauvegarde chiffrée complète pour sécuriser vos données en cas de panne matérielle.',
      backupButton: 'Créer une sauvegarde maintenant',
      restoreButton: 'Restaurer une sauvegarde ancienne',
      resetSystem: 'Réinitialiser le Système & Vider les Ventes de Test',
      resetSystemDesc:
        "Effacer toutes les ventes, crédits et données d'entraînement pour préparer le magasin à l'inauguration réelle.",
      resetSystemButton: 'Réinitialiser & Purger le Système',
      geminiTitle: "Paramètres d'Intégration Gemini AI OCR",
      geminiDesc:
        "Configurez la clé d'API pour l'extraction automatique des factures fournisseurs en arabe ou en français.",
      geminiKey: "Clé d'API Gemini (Gemini API Key)",
      geminiModel: 'Modèle IA (Gemini Model)',
      geminiTemp: 'Température / Liberté (Temperature)',
      geminiPrompt: 'Consignes Système pour la lecture des factures (System Prompt)',
      trainingMode: 'Mode Entraînement Caisse',
      trainingModeDesc:
        "Si activé, les ventes ne modifient pas le chiffre d'affaires réel pour faciliter la formation sans perturber le bilan comptable.",
    },
  },
};

```


===== FILE: src/main.tsx (17 lines) =====
```typescript
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App.tsx';
import { Toaster } from 'react-hot-toast';

import { ErrorBoundary } from './components/ErrorBoundary';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
      <Toaster position="top-center" />
    </ErrorBoundary>
  </StrictMode>
);

```


===== FILE: tailwind.config.js (15 lines) =====
```javascript
/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        primary: '#14b8a6', // Teal-500
        secondary: '#0f172a', // Slate-900
        accent: '#f59e0b', // Amber-500
      },
    },
  },
  plugins: [],
};

```


===== FILE: tsconfig.app.json (28 lines) =====
```json
{
  "compilerOptions": {
    "tsBuildInfoFile": "./node_modules/.tmp/tsconfig.app.tsbuildinfo",
    "target": "es2023",
    "lib": ["ES2023", "DOM"],
    "module": "esnext",
    "types": ["vite/client"],
    "skipLibCheck": true,

    /* Bundler mode */
    "moduleResolution": "bundler",
    "allowImportingTsExtensions": true,
    "verbatimModuleSyntax": false,
    "moduleDetection": "force",
    "noEmit": true,
    "jsx": "react-jsx",

    /* Linting */
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "noUnusedLocals": false,
    "noUnusedParameters": false,
    "erasableSyntaxOnly": false,
    "noFallthroughCasesInSwitch": true
  },
  "include": ["src"]
}

```


===== FILE: tsconfig.json (5 lines) =====
```json
{
  "files": [],
  "references": [{ "path": "./tsconfig.app.json" }, { "path": "./tsconfig.node.json" }]
}

```


===== FILE: tsconfig.node.json (25 lines) =====
```json
{
  "compilerOptions": {
    "tsBuildInfoFile": "./node_modules/.tmp/tsconfig.node.tsbuildinfo",
    "target": "es2023",
    "lib": ["ES2023"],
    "module": "esnext",
    "types": ["node"],
    "skipLibCheck": true,

    /* Bundler mode */
    "moduleResolution": "bundler",
    "allowImportingTsExtensions": true,
    "verbatimModuleSyntax": false,
    "moduleDetection": "force",
    "noEmit": true,

    /* Linting */
    "noUnusedLocals": true,
    "noUnusedParameters": true,
    "erasableSyntaxOnly": false,
    "noFallthroughCasesInSwitch": true
  },
  "include": ["vite.config.ts"]
}

```


===== FILE: vite.config.ts (73 lines) =====
```typescript
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png', 'masked-icon.svg'],
      manifest: {
        name: 'Younes POS & ERP',
        short_name: 'Younes POS',
        description: 'تطبيق إدارة السوبرماركت والجرد الذكي',
        theme_color: '#0f172a',
        background_color: '#f8fafc',
        display: 'standalone',
        start_url: '/mobile',
        icons: [
          {
            src: 'https://cdn-icons-png.flaticon.com/512/7582/7582084.png',
            sizes: '192x192',
            type: 'image/png',
          },
          {
            src: 'https://cdn-icons-png.flaticon.com/512/7582/7582084.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any maskable',
          },
        ],
      },
    }),
  ],
  server: {
    host: true,
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
      '/uploads': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
      '/socket.io': {
        target: 'http://localhost:3000',
        ws: true,
      },
    },
  },
  build: {
    outDir: 'dist',
  },
  test: {
    environment: 'jsdom',
    globals: true,
    exclude: ['e2e/**', 'node_modules/**'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
      thresholds: {
        lines: 40,
        functions: 40,
        branches: 40,
        statements: 40,
      },
    },
  },
});

```
