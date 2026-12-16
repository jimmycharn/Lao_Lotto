export type MemberBankCommand =
  | { type: 'add'; valid: true; bankName: string; bankAccount: string; accountDigits: string; accountName: string }
  | { type: 'add'; valid: false; reason: string }
  | { type: 'delete_request'; accountDigits: string; rawAccount: string }
  | { type: 'delete_confirm'; accountDigits: string }
  | { type: 'delete_cancel' }
  | { type: 'set_default'; accountDigits: string; rawAccount: string }
  | { type: 'list' };

const BANK_NAME_ALIASES: Array<{ pattern: RegExp; canonical: string }> = [
  { pattern: /^(?:ธนาคาร)?(?:กสิกรไทย|กสิกร|kbank|k-?bank|กสิกรฯ)$/i, canonical: 'ธนาคารกสิกรไทย' },
  { pattern: /^(?:ธนาคาร)?(?:ไทยพาณิชย์|scb)$/i, canonical: 'ธนาคารไทยพาณิชย์' },
  { pattern: /^(?:ธนาคาร)?(?:กรุงไทย|ktb)$/i, canonical: 'ธนาคารกรุงไทย' },
  { pattern: /^(?:ธนาคาร)?(?:กรุงเทพ|bbl)$/i, canonical: 'ธนาคารกรุงเทพ' },
  { pattern: /^(?:ธนาคาร)?(?:กรุงศรีอยุธยา|กรุงศรี|bay)$/i, canonical: 'ธนาคารกรุงศรีอยุธยา' },
  { pattern: /^(?:ธนาคาร)?(?:ออมสิน|gsb)$/i, canonical: 'ธนาคารออมสิน' },
  { pattern: /^(?:ธนาคาร)?(?:ทหารไทยธนชาต|ทหารไทย|ธนชาต|ทีทีบี|ttb|tmb)$/i, canonical: 'ธนาคารทหารไทยธนชาต (ttb)' },
  { pattern: /^(?:ธนาคาร)?(?:ธ\.?ก\.?ส\.?|เพื่อการเกษตร(?:และสหกรณ์การเกษตร)?|baac)$/i, canonical: 'ธนาคารเพื่อการเกษตรและสหกรณ์การเกษตร (ธ.ก.ส.)' },
  { pattern: /^(?:ธนาคาร)?(?:ซีไอเอ็มบี|cimb)$/i, canonical: 'ธนาคารซีไอเอ็มบี ไทย' },
  { pattern: /^(?:ธนาคาร)?(?:ยูโอบี|uob)$/i, canonical: 'ธนาคารยูโอบี' },
  { pattern: /^(?:ธนาคาร)?(?:เกียรตินาคินภัทร|เกียรตินาคิน|kkp)$/i, canonical: 'ธนาคารเกียรตินาคินภัทร' },
  { pattern: /^(?:ธนาคาร)?(?:ทิสโก้|tisco)$/i, canonical: 'ธนาคารทิสโก้' },
  { pattern: /^(?:ธนาคาร)?(?:แลนด์\s*แอนด์\s*เฮ้าส์|lh\s*bank|lh)$/i, canonical: 'ธนาคารแลนด์ แอนด์ เฮ้าส์' },
  { pattern: /^(?:ธนาคาร)?(?:อิสลาม|ibank)$/i, canonical: 'ธนาคารอิสลามแห่งประเทศไทย' },
  { pattern: /^(?:พร้อมเพย์|พร้อมเพย|prompt\s*pay|pp)$/i, canonical: 'พร้อมเพย์' },
  { pattern: /^(?:ทรูมันนี่|ทรูวอลเล็ท|truemoney|true\s*money|true\s*wallet)$/i, canonical: 'TrueMoney Wallet' },
];

export function normalizeBankAccountDigits(raw: string): string {
  return String(raw || '').replace(/[^\d]/g, '');
}

export function normalizeThaiBankName(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  for (const { pattern, canonical } of BANK_NAME_ALIASES) {
    if (pattern.test(trimmed)) {
      return canonical;
    }
  }
  if (/^(?:ธนาคาร|พร้อมเพย์|TrueMoney)/i.test(trimmed)) {
    return trimmed;
  }
  return `ธนาคาร${trimmed}`;
}

export function isMemberBankCommandText(text: string): boolean {
  return parseMemberBankCommand(text) !== null;
}

export function parseMemberBankCommand(rawText: string): MemberBankCommand | null {
  const text = String(rawText || '').trim();
  if (!text.startsWith('/')) return null;

  // 1. /ยืนยันลบบช <digits>
  const confirmDelMatch = text.match(/^\/ยืนยันลบบช(?:\s+(.+))?$/);
  if (confirmDelMatch) {
    return {
      type: 'delete_confirm',
      accountDigits: normalizeBankAccountDigits(confirmDelMatch[1] || ''),
    };
  }

  // 2. /ยกเลิกลบบช
  if (/^\/ยกเลิกลบบช(?:\s|$)/.test(text)) {
    return { type: 'delete_cancel' };
  }

  // 3. /เพิ่ม บช | /เพิ่มบช | /เพิ่ม บัญชี | /เพิ่มบัญชี
  const addHeaderMatch = text.match(/^\/เพิ่ม\s*(?:บช\.?|บัญชี)(?:[ \t]+([^\r\n]*))?(?:\r?\n([\s\S]*))?$/);
  if (addHeaderMatch) {
    const restSameLine = (addHeaderMatch[1] || '').trim();
    const restLines = (addHeaderMatch[2] || '')
      .split(/\r?\n/)
      .map(l => l.trim())
      .filter(Boolean);

    const lines = restSameLine ? [restSameLine, ...restLines] : restLines;

    if (lines.length < 2) {
      return { type: 'add', valid: false, reason: 'missing_fields' };
    }

    const bankName = normalizeThaiBankName(lines[0]);
    const rawAccount = lines[1];
    const accountDigits = normalizeBankAccountDigits(rawAccount);
    const accountName = lines.slice(2).join(' ').trim();

    if (!bankName) {
      return { type: 'add', valid: false, reason: 'missing_bank_name' };
    }
    if (accountDigits.length < 9 || accountDigits.length > 15) {
      return { type: 'add', valid: false, reason: 'invalid_account_number' };
    }

    return {
      type: 'add',
      valid: true,
      bankName,
      bankAccount: accountDigits,
      accountDigits,
      accountName,
    };
  }

  // 4. /ลบ บช [เลขบัญชี] | /ลบบช [เลขบัญชี]
  const deleteMatch = text.match(/^\/ลบ\s*(?:บช\.?|บัญชี)(?:\s+(.+))?$/);
  if (deleteMatch) {
    const rawAccount = (deleteMatch[1] || '').trim();
    return {
      type: 'delete_request',
      rawAccount,
      accountDigits: normalizeBankAccountDigits(rawAccount),
    };
  }

  // 5. /บช หลัก [เลขบัญชี] | /บชหลัก [เลขบัญชี] | /บัญชี หลัก [เลขบัญชี]
  const defaultMatch = text.match(/^\/(?:บช\.?|บัญชี)\s*หลัก(?:\s+(.+))?$/);
  if (defaultMatch) {
    const rawAccount = (defaultMatch[1] || '').trim();
    return {
      type: 'set_default',
      rawAccount,
      accountDigits: normalizeBankAccountDigits(rawAccount),
    };
  }

  // 6. /บช or /บัญชี (list own accounts)
  if (/^\/(?:บช\.?|บัญชี)$/.test(text)) {
    return { type: 'list' };
  }

  return null;
}

export function buildDeleteBankConfirmQuickReply(accountDigits: string) {
  return {
    items: [
      {
        type: 'action',
        action: {
          type: 'message',
          label: '✅ ยืนยันลบ',
          text: `/ยืนยันลบบช ${accountDigits}`,
        },
      },
      {
        type: 'action',
        action: {
          type: 'message',
          label: '❌ ยกเลิก',
          text: '/ยกเลิกลบบช',
        },
      },
    ],
  };
}

export function formatMemberBankListText(
  accounts: Array<{ bank_name?: string | null; bank_account?: string | null; account_name?: string | null; is_default?: boolean | null }>
): string {
  if (!accounts || accounts.length === 0) {
    return 'ยังไม่มีบัญชีธนาคารในระบบค่ะ';
  }
  return accounts
    .map((acc, idx) => {
      const star = acc.is_default ? ' ⭐(หลัก)' : '';
      const namePart = acc.account_name ? `\n   ชื่อบัญชี: ${acc.account_name}` : '';
      return `${idx + 1}. ${acc.bank_name || ''} ${acc.bank_account || ''}${star}${namePart}`;
    })
    .join('\n');
}

export const ADD_BANK_HELP_TEXT =
  `🏦 วิธีเพิ่มบัญชีธนาคาร:\n` +
  `/เพิ่ม บช\n` +
  `[ชื่อธนาคาร]\n` +
  `[เลขบัญชี]\n` +
  `[ชื่อบัญชี]\n\n` +
  `ตัวอย่าง:\n` +
  `/เพิ่ม บช\n` +
  `กรุงไทย\n` +
  `6621607806\n` +
  `น.ส. สุพรรณี เงินสยาม`;
