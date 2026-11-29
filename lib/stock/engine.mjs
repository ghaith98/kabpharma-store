// Domain rules extracted without changes from the supplied KAB Stock portable app.
const MAX_UNITS = 1_000_000_000_000;
const numberFormatter = new Intl.NumberFormat('en-US', {maximumFractionDigits: 0});
const format = value => numberFormatter.format(value);
const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[char]));
const fold = value => String(value ?? '').trim().replace(/\s+/g, ' ').toLowerCase()
  .replace(/[أإآ]/g, 'ا').replace(/[\u064b-\u065fـ]/g, '');
const uuid = () => crypto.randomUUID();
const displayDate = value => value ? value.split('-').reverse().join('/') : '—';
function today() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
function whole(raw, label = 'الكمية') {
  const text = String(raw ?? '').trim().replace(/[٠-٩]/g, char => String(char.charCodeAt(0) - 1632))
    .replace(/[۰-۹]/g, char => String(char.charCodeAt(0) - 1776)).replace(/[,٬\s]/g, '');
  const value = Number(text);
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(value) || value > MAX_UNITS) {
    throw Error(`أدخل ${label} كعدد صحيح من صفر إلى ${format(MAX_UNITS)}.`);
  }
  return value;
}
// Money is rounded to cents; stored totals must remain exact safe integers in cents.
function amount(raw, label = 'المبلغ', optional = false) {
  const text = String(raw ?? '').trim().replace(/[٠-٩]/g, c => String(c.charCodeAt(0)-1632))
    .replace(/[۰-۹]/g, c => String(c.charCodeAt(0)-1776)).replace(/[,٬\s]/g, '').replace(/٫/g, '.');
  if (!text && optional) return null;
  const value = Number(text);
  if (!/^\d+(\.\d{1,2})?$/.test(text) || !Number.isFinite(value) || value > 1e12) throw Error(`أدخل ${label} كرقم موجب أو صفر، بمنزلتين عشريتين كحد أقصى.`);
  return Math.round(value * 100) / 100;
}
const money = value => value == null ? '—' : new Intl.NumberFormat('en-US', {maximumFractionDigits: 2}).format(value) + ' ل.س';
function discountedPrice(publicPrice, percent) {
  return Number((BigInt(Math.round(publicPrice*100)) * BigInt(10000-Math.round(percent*100)) + 5000n)/10000n)/100;
}
function saleTotals(source, units) {
  const cost = Math.round(source.unitCost * 100) * units;
  const revenue = Math.round(source.unitSalePrice * 100) * units;
  if (![cost, revenue, revenue-cost].every(Number.isSafeInteger)) throw Error('إجمالي المبلغ كبير جداً.');
  return {...source, totalCost: cost/100, totalSale: revenue/100, profit: (revenue-cost)/100};
}
function priceMovement(data, payload, old) {
  if (payload.kind !== 'out') return null;
  const categoryId = payload.categoryId ?? old?.sale?.categoryId;
  if (!categoryId) return null;
  if (old?.sale && old.productId === payload.productId && categoryId === old.sale.categoryId && !payload.reprice) {
    return saleTotals(old.sale, payload.units);
  }
  const product = data.products.find(p => p.id === payload.productId);
  const category = (data.categories || []).find(c => c.id === categoryId);
  if (!category) throw Error('اختر فئة بيع موجودة.');
  if (product?.unitCost == null || product?.publicPrice == null) throw Error('أدخل كلفة العبوة وسعر العموم في بيانات الصنف أولاً.');
  const unitSalePrice = discountedPrice(product.publicPrice, category.discountPercent);
  return saleTotals({categoryId, categoryName: category.name, discountPercent: category.discountPercent,
    unitCost: product.unitCost, publicPrice: product.publicPrice, unitSalePrice}, payload.units);
}
function profitReport(data, from = '', to = '', category = '') {
  const list = data.movements.filter(m => m.kind === 'out' && (!from || m.date >= from) && (!to || m.date <= to)
    && (!category || m.sale?.categoryId === category));
  const priced = list.filter(m => m.sale);
  const total = key => {
    const cents = priced.reduce((n,m) => n + Math.round(m.sale[key]*100), 0);
    if (!Number.isSafeInteger(cents)) throw Error('إجمالي التقرير كبير جداً؛ اختر فترة أقصر.');
    return cents/100;
  };
  return {priced, unpriced: list.length-priced.length, revenue: total('totalSale'), cost: total('totalCost'), profit: total('profit')};
}
function validDate(value, optional = false) {
  if (optional && value === '') return;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)
      || Number.isNaN(Date.parse(value + 'T00:00:00Z'))
      || new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) !== value) {
    throw Error('التاريخ غير صالح.');
  }
}
function unitsFrom(cases, singles, pack) {
  const units = cases * pack + singles;
  if (!Number.isSafeInteger(units) || units < 0 || units > MAX_UNITS) throw Error('الكمية كبيرة جداً.');
  return units;
}
function splitUnits(units, pack) {
  return {cases: Math.floor(units / pack), singles: units % pack};
}
function productLabel(product) {
  return [product.name, product.variant].filter(Boolean).join(' · ');
}
function chronological(left, right) {
  return left.date.localeCompare(right.date) || left.sequence - right.sequence;
}
function project(data) {
  const balances = new Map(data.products.map(product => [product.id, {
    product, units: product.openingUnits, incoming: 0, outgoing: 0
  }]));
  for (const movement of data.movements.slice().sort(chronological)) {
    const balance = balances.get(movement.productId);
    if (!balance) throw Error('إحدى الحركات مرتبطة بصنف غير موجود.');
    if (movement.date < balance.product.openingDate) {
      throw Error(`حركة ${productLabel(balance.product)} بتاريخ يسبق بدء الجرد. عدّل تاريخ الحركة أو تاريخ بدء الجرد.`);
    }
    if (movement.kind === 'in') {
      balance.units += movement.units;
      balance.incoming += movement.units;
    } else {
      balance.units -= movement.units;
      balance.outgoing += movement.units;
    }
    if (!Number.isSafeInteger(balance.units) || balance.units > MAX_UNITS) throw Error('رصيد الصنف كبير جداً.');
    if (balance.units < 0) {
      throw Error(`الكمية المسحوبة من ${productLabel(balance.product)} تتجاوز الرصيد بتاريخ ${displayDate(movement.date)}.`);
    }
  }
  return balances;
}
function validate(data) {
  if (data?.format !== 'kab-stock' || data.schema !== 1 || !Number.isSafeInteger(data.version)
      || data.version < 0 || !Array.isArray(data.products) || !Array.isArray(data.movements)) {
    throw Error('ملف المستودع غير صالح.');
  }
  const ids = new Set();
  const names = new Set();
  const numbers = new Set();
  function checkID(record) {
    if (typeof record.id !== 'string' || !/^[a-zA-Z0-9-]+$/.test(record.id) || ids.has(record.id)) {
      throw Error('معرّف مكرر أو غير صالح.');
    }
    ids.add(record.id);
  }
  function checkUnits(value, positive = false) {
    if (!Number.isSafeInteger(value) || value < (positive ? 1 : 0) || value > MAX_UNITS) throw Error('كمية غير صالحة.');
  }
  if (data.categories !== undefined && !Array.isArray(data.categories)) throw Error('فئات البيع غير صالحة.');
  const categoryNames = new Set();
  for (const category of data.categories || []) {
    checkID(category);
    if (typeof category.name !== 'string' || !category.name.trim() || categoryNames.has(fold(category.name))) throw Error('اسم الفئة فارغ أو مكرر.');
    categoryNames.add(fold(category.name));
    if (amount(category.discountPercent, 'نسبة الخصم') !== category.discountPercent || category.discountPercent > 100) throw Error('الخصم بين 0 و100٪.');
  }
  checkID(data);
  if (!Number.isSafeInteger(data.nextMovement) || data.nextMovement < 1) throw Error('تسلسل الحركات غير صالح.');
  for (const product of data.products) {
    checkID(product);
    if (typeof product.name !== 'string' || !product.name.trim() || typeof product.variant !== 'string') {
      throw Error('أدخل اسم الصنف والسعة بشكل صحيح.');
    }
    const nameKey = JSON.stringify([fold(product.name), fold(product.variant)]);
    if (names.has(nameKey)) throw Error('هذا الصنف بنفس السعة مسجّل مسبقاً.');
    names.add(nameKey);
    checkUnits(product.packSize, true);
    if (product.packSize > 1_000_000) throw Error('عدد العبوات بالطرد كبير جداً.');
    for (const key of ['unitCost', 'publicPrice']) {
      if (product[key] != null && amount(product[key]) !== product[key]) throw Error('سعر غير صالح.');
    }
    checkUnits(product.openingUnits);
    validDate(product.openingDate);
    validDate(product.expiry, true);
  }
  for (const movement of data.movements) {
    checkID(movement);
    if (!['in', 'out'].includes(movement.kind)) throw Error('نوع الحركة غير صالح.');
    checkUnits(movement.units, true);
    checkUnits(movement.packSize, true);
    checkUnits(movement.enteredCases);
    checkUnits(movement.enteredSingles);
    if (movement.units !== unitsFrom(movement.enteredCases, movement.enteredSingles, movement.packSize)) {
      throw Error('كمية الحركة لا تطابق الطرود والمفرد.');
    }
    if (!Number.isSafeInteger(movement.sequence) || movement.sequence < 1 || numbers.has(movement.sequence)) {
      throw Error('رقم الحركة مكرر أو غير صالح.');
    }
    numbers.add(movement.sequence);
    if (movement.sale != null) {
      const sale = movement.sale;
      if (movement.kind !== 'out' || typeof sale.categoryId !== 'string' || !sale.categoryId || typeof sale.categoryName !== 'string' || !sale.categoryName.trim()) throw Error('تسعير حركة غير صالح.');
      for (const key of ['unitCost','publicPrice','unitSalePrice','discountPercent']) {
        if (amount(sale[key]) !== sale[key]) throw Error('تسعير حركة غير صالح.');
      }
      if (sale.discountPercent > 100) throw Error('نسبة غير صالحة.');
      const expectedPrice = discountedPrice(sale.publicPrice, sale.discountPercent);
      const totals = saleTotals(sale, movement.units);
      if (expectedPrice !== sale.unitSalePrice || ['totalSale','totalCost','profit'].some(k => sale[k] !== totals[k])) throw Error('مجاميع البيع غير مطابقة.');
    }
    validDate(movement.date);
    if (typeof movement.note !== 'string') throw Error('ملاحظة الحركة غير صالحة.');
  }
  project(data);
  return data;
}
function freshData() {
  return {format: 'kab-stock', schema: 1, id: uuid(), version: 0, products: [], movements: [], categories: [], nextMovement: 1};
}
function applyAction(data, action) {
  const next = structuredClone(data);
  const payload = action.payload;
  if (action.type === 'category') {
    next.categories ||= [];
    const old = next.categories.find(c => c.id === payload.id);
    if (payload.id && !old) throw Error('الفئة غير موجودة.');
    const record = {id: old?.id || uuid(), name: payload.name.trim(), discountPercent: payload.discountPercent};
    next.categories = old ? next.categories.map(c => c.id === old.id ? record : c) : [...next.categories, record];
  } else if (action.type === 'category-delete') {
    next.categories = (next.categories || []).filter(c => c.id !== payload.id);
  } else if (action.type === 'product') {
    const old = next.products.find(product => product.id === payload.id);
    if (payload.id && !old) throw Error('الصنف غير موجود.');
    const product = {...payload, id: old?.id || uuid()};
    if (old) next.products = next.products.map(item => item.id === old.id ? product : item);
    else next.products.push(product);
  } else if (action.type === 'movement') {
    const product = next.products.find(product => product.id === payload.productId);
    if (!product) throw Error('اختر الصنف والسعة.');
    const old = next.movements.find(movement => movement.id === payload.id);
    if (payload.id && !old) throw Error('الحركة غير موجودة.');
    const sequence = old?.sequence || Math.max(next.nextMovement, ...next.movements.map(item => item.sequence + 1), 1);
    const movement = {...payload, id: old?.id || uuid(), sequence, sale: priceMovement(next, payload, old)};
    delete movement.categoryId; delete movement.reprice;
    if (old) next.movements = next.movements.map(item => item.id === old.id ? movement : item);
    else next.movements.push(movement);
    next.nextMovement = Math.max(next.nextMovement, sequence + 1);
  } else if (action.type === 'movement-delete') {
    if (!next.movements.some(item => item.id === payload.id)) throw Error('الحركة غير موجودة.');
    next.movements = next.movements.filter(item => item.id !== payload.id);
  } else if (action.type === 'product-delete') {
    if (!next.products.some(item => item.id === payload.id)) throw Error('الصنف غير موجود.');
    next.products = next.products.filter(item => item.id !== payload.id);
    next.movements = next.movements.filter(item => item.productId !== payload.id);
  } else {
    throw Error('عملية غير معروفة.');
  }
  return validate(next);
}


export {validate, freshData, applyAction, project, profitReport, discountedPrice, saleTotals, unitsFrom, splitUnits};
export const validateState = validate;
export function parsePacket(raw) {
 const state=validate(JSON.parse(raw));
 return {format:'kab-stock', id:state.id,version:state.version,actor:'admin',state};
}
