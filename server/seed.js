if (process.env.NODE_ENV === 'production') {
  throw new Error('Refusing to run seed.js in production.');
}
const { db } = require('./db');

const numProducts = 6500;
const categories = [
  'Electronics',
  'Clothing',
  'Food',
  'Beverages',
  'Home',
  'Tools',
  'Toys',
  'Books',
  'Automotive',
  'Sports',
];
const units = ['piece', 'box', 'kg', 'liter', 'pack'];

const insertProduct = db.prepare(`
  INSERT INTO products (
    barcode, name, category, unitType, unitsPerPack,
    buyPrice, sellPrice, creditPrice, wholesalePrice, semiWholesalePrice,
    shopStock, warehouseStock, minStock, status, imageUrl
  )
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);

const insertAll = db.transaction(() => {
  for (let i = 1; i <= numProducts; i++) {
    const barcode = `1000${String(i).padStart(8, '0')}`;
    const name = `منتج وهمي ${i}`;
    const category = categories[Math.floor(Math.random() * categories.length)];
    const unitType = units[Math.floor(Math.random() * units.length)];
    const unitsPerPack = Math.floor(Math.random() * 10) + 1;

    const buyPrice = +(Math.random() * 100).toFixed(2);
    const sellPrice = +(buyPrice * 1.5).toFixed(2);
    const creditPrice = +(buyPrice * 1.6).toFixed(2);
    const wholesalePrice = +(buyPrice * 1.2).toFixed(2);
    const semiWholesalePrice = +(buyPrice * 1.3).toFixed(2);

    const shopStock = Math.floor(Math.random() * 100);
    const warehouseStock = Math.floor(Math.random() * 500);
    const minStock = 5;
    const status = 'active';
    const imageUrl = `https://picsum.photos/seed/${i}/200`;

    insertProduct.run(
      barcode,
      name,
      category,
      unitType,
      unitsPerPack,
      buyPrice,
      sellPrice,
      creditPrice,
      wholesalePrice,
      semiWholesalePrice,
      shopStock,
      warehouseStock,
      minStock,
      status,
      imageUrl
    );
  }
});

try {
  insertAll();
  console.log(`Successfully inserted ${numProducts} dummy products into the database.`);
} catch (error) {
  console.error('Error inserting products:', error);
}
