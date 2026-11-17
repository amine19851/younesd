import type { Customer, CartItem } from '../shared/types';
import { formatDZD } from '../shared/utils/format';

/**
 * Generate a WhatsApp URL that pre-fills a professional Arabic receipt.
 */
export function generateReceiptLink(
  cart: CartItem[],
  total: number,
  discount: number,
  receiptNumber: string,
  customer?: Customer | null
): string {
  const storeName = 'سوبر ماركت المستقبل';
  const dateStr = new Date().toLocaleString('ar-DZ');

  let text = '🧾 فاتورة متجر ' + storeName + '\n';
  text += '📅 ' + dateStr + ' | رقم: ' + receiptNumber + '\n';
  text += '─────────────────\n';

  cart.forEach(item => {
    const qty = item.isScale ? item.qty.toFixed(3) : item.qty.toString();
    const itemTotal = formatDZD(item.price * item.qty);
    text += '• ' + item.name + ' × ' + qty + ' = ' + itemTotal + '\n';
  });

  text += '─────────────────\n';

  if (discount > 0) {
    text += '🏷️ الخصم: ' + formatDZD(discount) + '\n';
  }

  text += '💰 المجموع الكلي: ' + formatDZD(total) + '\n';

  if (customer) {
    text += '─────────────────\n';
    text += '👤 الزبون: ' + customer.name + '\n';

    // Fallbacks to determine the current debt correctly
    let debt = 0;
    if (typeof customer.currentDebtCents === 'number') {
      debt = customer.currentDebtCents / 100;
    } else if (typeof customer.debt === 'number') {
      debt = customer.debt;
    } else if (typeof customer.balance === 'number') {
      debt = customer.balance;
    }

    if (debt > 0) {
      text += '💳 إجمالي الديون المستحقة: ' + formatDZD(debt) + '\n';
    } else if (debt < 0) {
      text += '💳 رصيد دائن لك: ' + formatDZD(Math.abs(debt)) + '\n';
    }
  }

  text += '✅ شكراً لتعاملكم معنا!\n';

  const encodedText = encodeURIComponent(text);

  if (customer?.phone) {
    let phone = customer.phone.replace(/[\s-]/g, '');
    if (phone.startsWith('0') && phone.length === 10) {
      phone = '213' + phone.substring(1);
    }
    return 'https://wa.me/' + phone + '?text=' + encodedText;
  }

  return 'https://wa.me/?text=' + encodedText;
}

/**
 * Generate a WhatsApp URL that pre-fills a professional Arabic debt reminder message.
 */
export function generateDebtReminderLink(
  customer: Customer,
  storeName: string = 'SuperPOS'
): string {
  const dateStr = new Date().toLocaleDateString('ar-DZ');

  let debt = 0;
  if (typeof customer.currentDebtCents === 'number') {
    debt = customer.currentDebtCents / 100;
  } else if (typeof customer.debt === 'number') {
    debt = customer.debt;
  } else if (typeof customer.balance === 'number') {
    debt = customer.balance;
  }

  let text = 'السلام عليكم ورحمة الله وبركاته،\n';
  text += 'أخي الكريم ' + (customer.name || '') + '،\n';
  text +=
    'نود تذكيركم بلطف من طرف متجر *' +
    storeName +
    '* بأن رصيد حسابكم المتبقي في الدفتر حتى تاريخ ' +
    dateStr +
    ' هو:\n';
  text += '💰 *' + formatDZD(debt) + '*\n\n';
  text += 'نسعد دائماً بخدمتكم وتواصلكم معنا. شكراً جزيلاً لثقتكم!';

  const encodedText = encodeURIComponent(text);

  if (customer.phone) {
    let phone = customer.phone.replace(/[\s-]/g, '');
    if (phone.startsWith('0') && phone.length === 10) {
      phone = '213' + phone.substring(1);
    }
    return 'https://wa.me/' + phone + '?text=' + encodedText;
  }

  return 'https://wa.me/?text=' + encodedText;
}

/**
 * Generate a WhatsApp URL to communicate with a supplier or logistics driver.
 */
export function generateSupplierWhatsAppLink(
  supplier: { name: string; phone?: string; company?: string },
  customText?: string
): string {
  const defaultText = `السلام عليكم ورحمة الله، الأخ ${supplier.name} (${supplier.company || ''})، نتواصل معكم بخصوص حساب التوريد والطلبيات لمحلنا.`;
  const text = customText || defaultText;
  const encodedText = encodeURIComponent(text);

  if (supplier.phone) {
    let phone = supplier.phone.replace(/[\s-]/g, '');
    if (phone.startsWith('0') && phone.length === 10) {
      phone = '213' + phone.substring(1);
    }
    return 'https://wa.me/' + phone + '?text=' + encodedText;
  }

  return 'https://wa.me/?text=' + encodedText;
}
