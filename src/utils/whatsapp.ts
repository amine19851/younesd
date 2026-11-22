import type { Customer, CartItem } from '../shared/types';
import { formatDZD } from '../shared/utils/format';

/**
 * Format and normalize an Algerian (or international) phone number for WhatsApp URLs.
 * Strips all non-digit characters (+, spaces, dashes, parentheses),
 * normalizes 00213 -> 213, and 05/06/07 (10 digits) -> 2135/2136/2137.
 */
export function formatWhatsAppPhone(phoneStr?: string | null): string {
  if (!phoneStr) return '';
  let phone = phoneStr.replace(/\D/g, '');
  if (phone.startsWith('00213')) {
    phone = phone.substring(2);
  } else if (phone.startsWith('0') && phone.length === 10) {
    phone = '213' + phone.substring(1);
  }
  return phone;
}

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
    const phone = formatWhatsAppPhone(customer.phone);
    if (phone) {
      return 'https://wa.me/' + phone + '?text=' + encodedText;
    }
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

  let text = '';
  if (debt > 0) {
    text = 'السلام عليكم ورحمة الله وبركاته،\n';
    text += 'أخي الكريم ' + (customer.name || '') + '،\n';
    text +=
      'نود تذكيركم بلطف من طرف متجر *' +
      storeName +
      '* بأن رصيد حسابكم المتبقي في الدفتر حتى تاريخ ' +
      dateStr +
      ' هو:\n';
    text += '💰 *' + formatDZD(debt) + '*\n\n';
    text += 'نسعد دائماً بخدمتكم وتواصلكم معنا. شكراً جزيلاً لثقتكم!';
  } else if (debt < 0 || (customer.creditBalance && customer.creditBalance > 0)) {
    const advance = Math.abs(debt) || customer.creditBalance || 0;
    text = 'السلام عليكم ورحمة الله وبركاته،\n';
    text += 'أخي الكريم ' + (customer.name || '') + '،\n';
    text +=
      'نحييكم من طرف متجر *' +
      storeName +
      '* ونفيدكم بأن لديكم رصيداً دائناً (تسبيق) في حسابكم بقيمة:\n';
    text += '💰 *' + formatDZD(advance) + '*\n\n';
    text += 'نسعد دائماً بخدمتكم وتواصلكم معنا!';
  } else {
    text = 'السلام عليكم ورحمة الله وبركاته،\n';
    text += 'أخي الكريم ' + (customer.name || '') + '،\n';
    text +=
      'نحييكم من طرف متجر *' +
      storeName +
      '* ويسرنا إبلاغكم بأن رصيد حسابكم خالص بالكامل (0 د.ج).\n\n';
    text += 'شكراً جزيلاً لوفائكم ونسعد دائماً بزيارتكم!';
  }

  const encodedText = encodeURIComponent(text);

  if (customer.phone) {
    const phone = formatWhatsAppPhone(customer.phone);
    if (phone) {
      return 'https://wa.me/' + phone + '?text=' + encodedText;
    }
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
    const phone = formatWhatsAppPhone(supplier.phone);
    if (phone) {
      return 'https://wa.me/' + phone + '?text=' + encodedText;
    }
  }

  return 'https://wa.me/?text=' + encodedText;
}
