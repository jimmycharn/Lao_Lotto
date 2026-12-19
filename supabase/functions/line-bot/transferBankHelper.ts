export interface TransferBankInfo {
  direction: 'member_to_dealer' | 'dealer_to_member';
  title: string;
  bankName: string;
  bankAccount: string;
  accountName: string;
}

export interface PickTransferBankInput {
  memberNet: number; // > 0: member wins (dealer pays member); < 0: dealer wins (member pays dealer)
  assignedDealerBankId?: string | null;
  dealerBanks?: Array<{
    id?: string;
    bank_name?: string | null;
    bank_account?: string | null;
    account_name?: string | null;
    is_default?: boolean | null;
  }>;
  assignedMemberBankId?: string | null;
  memberBanks?: Array<{
    id?: string;
    bank_name?: string | null;
    bank_account?: string | null;
    account_name?: string | null;
    is_default?: boolean | null;
  }>;
  memberProfileBank?: {
    bank_name?: string | null;
    bank_account?: string | null;
    account_name?: string | null;
  } | null;
}

/**
 * Pure selector for transfer bank account after round result announcement.
 * - memberNet < 0 (dealer wins / member must pay dealer):
 *     assigned dealer bank -> dealer default bank -> first dealer bank -> null
 * - memberNet > 0 (member wins / dealer must pay member):
 *     assigned member bank -> member default bank -> first member bank -> profile bank -> null
 * - memberNet === 0: null
 */
export function selectTransferBankAccount(input: PickTransferBankInput): TransferBankInfo | null {
  const {
    memberNet,
    assignedDealerBankId,
    dealerBanks = [],
    assignedMemberBankId,
    memberBanks = [],
    memberProfileBank = null,
  } = input;

  if (!Number.isFinite(memberNet) || memberNet === 0) {
    return null;
  }

  if (memberNet < 0) {
    const validDealerBanks = (dealerBanks || []).filter(b => b && String(b.bank_account || '').trim() !== '');
    if (validDealerBanks.length === 0) return null;

    const chosen =
      (assignedDealerBankId ? validDealerBanks.find(b => b.id === assignedDealerBankId) : undefined) ||
      validDealerBanks.find(b => b.is_default === true) ||
      validDealerBanks[0];

    if (!chosen) return null;
    return {
      direction: 'member_to_dealer',
      title: '🏦 บัญชีสำหรับโอนชำระ (เจ้ามือ)',
      bankName: String(chosen.bank_name || '').trim(),
      bankAccount: String(chosen.bank_account || '').trim(),
      accountName: String(chosen.account_name || '').trim(),
    };
  }

  // memberNet > 0: dealer pays member
  const validMemberBanks = (memberBanks || []).filter(b => b && String(b.bank_account || '').trim() !== '');
  const chosenMemberBank =
    (assignedMemberBankId ? validMemberBanks.find(b => b.id === assignedMemberBankId) : undefined) ||
    validMemberBanks.find(b => b.is_default === true) ||
    validMemberBanks[0];

  if (chosenMemberBank) {
    return {
      direction: 'dealer_to_member',
      title: '🏦 บัญชีรับเงิน (สมาชิก)',
      bankName: String(chosenMemberBank.bank_name || '').trim(),
      bankAccount: String(chosenMemberBank.bank_account || '').trim(),
      accountName: String(chosenMemberBank.account_name || '').trim(),
    };
  }

  if (memberProfileBank && String(memberProfileBank.bank_account || '').trim() !== '') {
    return {
      direction: 'dealer_to_member',
      title: '🏦 บัญชีรับเงิน (สมาชิก)',
      bankName: String(memberProfileBank.bank_name || '').trim(),
      bankAccount: String(memberProfileBank.bank_account || '').trim(),
      accountName: String(memberProfileBank.account_name || '').trim(),
    };
  }

  return null;
}

export function normalizeTransferBankLotteryKey(lotteryType?: string | null): string {
  const raw = String(lotteryType || '').trim().toLowerCase();
  if (!raw) return '';
  if (raw === 'thai' || raw.startsWith('thai')) return 'thai';
  if (raw === 'lao' || raw.startsWith('lao')) return 'lao';
  if (raw === 'hanoi' || raw.startsWith('hanoi')) return 'hanoi';
  if (raw === 'malay' || raw.startsWith('malay') || raw.includes('magnum') || raw.includes('toto') || raw.includes('damacai')) return 'malay';
  if (raw === 'stock' || raw.startsWith('stock')) return 'stock';
  return raw;
}

export function resolvePerTypeBankId(
  byTypeMap?: Record<string, string | null> | null,
  legacyId?: string | null,
  lotteryType?: string | null
): string | null {
  const key = normalizeTransferBankLotteryKey(lotteryType);
  if (key && byTypeMap && typeof byTypeMap === 'object' && byTypeMap[key]) {
    return String(byTypeMap[key]);
  }
  return legacyId || null;
}

/**
 * Fetches membership + bank account rows from Supabase and resolves the transfer bank account.
 */
export async function fetchTransferBankAccount(
  supabase: any,
  params: { dealerId?: string | null; memberUserId?: string | null; memberNet: number; lotteryType?: string | null }
): Promise<TransferBankInfo | null> {
  const { dealerId, memberUserId, memberNet, lotteryType } = params;
  if (!dealerId || !memberUserId || !Number.isFinite(memberNet) || memberNet === 0) {
    return null;
  }

  try {
    let membership: any = null;
    const { data: membershipWithMaps, error: mapColErr } = await supabase
      .from('user_dealer_memberships')
      .select('assigned_bank_account_id, member_bank_account_id, assigned_bank_accounts_by_type, member_bank_accounts_by_type')
      .eq('dealer_id', dealerId)
      .eq('user_id', memberUserId)
      .maybeSingle();

    if (mapColErr) {
      // Graceful fallback if migration 290 has not been applied yet
      const { data: legacyMembership } = await supabase
        .from('user_dealer_memberships')
        .select('assigned_bank_account_id, member_bank_account_id')
        .eq('dealer_id', dealerId)
        .eq('user_id', memberUserId)
        .maybeSingle();
      membership = legacyMembership;
    } else {
      membership = membershipWithMaps;
    }

    if (memberNet < 0) {
      const { data: dealerBanks } = await supabase
        .from('dealer_bank_accounts')
        .select('id, bank_name, bank_account, account_name, is_default')
        .eq('dealer_id', dealerId)
        .order('is_default', { ascending: false })
        .order('created_at', { ascending: true });

      const resolvedDealerBankId = resolvePerTypeBankId(
        membership?.assigned_bank_accounts_by_type,
        membership?.assigned_bank_account_id,
        lotteryType
      );

      return selectTransferBankAccount({
        memberNet,
        assignedDealerBankId: resolvedDealerBankId,
        dealerBanks: dealerBanks || [],
      });
    }

    const [memberBanksRes, memberProfileRes] = await Promise.all([
      supabase
        .from('user_bank_accounts')
        .select('id, bank_name, bank_account, account_name, is_default')
        .eq('user_id', memberUserId)
        .order('is_default', { ascending: false })
        .order('created_at', { ascending: true }),
      supabase
        .from('profiles')
        .select('bank_name, bank_account, full_name')
        .eq('id', memberUserId)
        .maybeSingle(),
    ]);

    const resolvedMemberBankId = resolvePerTypeBankId(
      membership?.member_bank_accounts_by_type,
      membership?.member_bank_account_id,
      lotteryType
    );

    return selectTransferBankAccount({
      memberNet,
      assignedMemberBankId: resolvedMemberBankId,
      memberBanks: memberBanksRes?.data || [],
      memberProfileBank: memberProfileRes?.data
        ? {
            bank_name: memberProfileRes.data.bank_name,
            bank_account: memberProfileRes.data.bank_account,
            account_name: memberProfileRes.data.full_name,
          }
        : null,
    });
  } catch (err) {
    console.error('[fetchTransferBankAccount] Error resolving transfer bank:', err);
    return null;
  }
}

export type PayoutDisplayMode = 'net' | 'prize';

export interface PostAnnouncementPaymentSummary {
  hasPastDebt: boolean;
  payoutMode: PayoutDisplayMode;
  canTogglePayoutMode: boolean;
  pastDebtTotal: number;
  currentWin: number;
  currentRemaining: number;
  dueNowAmount: number; // > 0: member pays dealer, < 0: dealer pays member, 0: settled
  dueNextRoundAmount: number | null; // non-null when hasPastDebt OR payoutMode === 'prize'
  memberNetForBank: number; // < 0: member_to_dealer, > 0: dealer_to_member, 0: none
  dueNowLabel: string;
  dueNowColor: string;
}

/**
 * Computes post-announcement settlement lines below สรุปยอดสุทธิ:
 * - If member has overdue past debt (pastDebtTotal > 0):
 *     dueNowAmount = pastDebtTotal - currentWin
 *     dueNextRoundAmount = currentRemaining
 * - If no past debt AND currentWin > 0 AND payoutMode === 'prize':
 *     dueNowAmount = -currentWin (dealer pays full prize to member)
 *     dueNextRoundAmount = currentRemaining (member pays net bet next round)
 * - If no past debt (default payoutMode === 'net'):
 *     dueNowAmount = currentRemaining - currentWin
 *     dueNextRoundAmount = null
 */
export function computePostAnnouncementPaymentSummary(params: {
  currentRemaining: number;
  currentWin: number;
  pastDebtTotal: number;
  payoutMode?: PayoutDisplayMode;
}): PostAnnouncementPaymentSummary {
  const currentRemaining = Math.round(Number(params.currentRemaining) || 0);
  const currentWin = Math.round(Number(params.currentWin) || 0);
  const pastDebtTotal = Math.max(0, Math.round(Number(params.pastDebtTotal) || 0));
  const hasPastDebt = pastDebtTotal > 0;
  const canTogglePayoutMode = !hasPastDebt && currentWin > 0;
  const effectiveMode: PayoutDisplayMode = canTogglePayoutMode && params.payoutMode === 'prize' ? 'prize' : 'net';

  let dueNowAmount: number;
  let dueNextRoundAmount: number | null;

  if (hasPastDebt) {
    dueNowAmount = Math.round(pastDebtTotal - currentWin);
    dueNextRoundAmount = currentRemaining;
  } else if (effectiveMode === 'prize') {
    dueNowAmount = -currentWin;
    dueNextRoundAmount = currentRemaining;
  } else {
    dueNowAmount = Math.round(currentRemaining - currentWin);
    dueNextRoundAmount = null;
  }

  let dueNowLabel = '฿0 (เสมอ)';
  let dueNowColor = '#64748b';
  if (effectiveMode === 'prize' && !hasPastDebt) {
    dueNowLabel = `จ่ายรางวัล ฿${currentWin.toLocaleString('th-TH')}`;
    dueNowColor = '#10b981';
  } else if (dueNowAmount > 0) {
    dueNowLabel = `ต้องจ่าย ฿${dueNowAmount.toLocaleString('th-TH')}`;
    dueNowColor = '#ef4444';
  } else if (dueNowAmount < 0) {
    dueNowLabel = `ต้องเก็บ ฿${Math.abs(dueNowAmount).toLocaleString('th-TH')}`;
    dueNowColor = '#10b981';
  }

  return {
    hasPastDebt,
    payoutMode: effectiveMode,
    canTogglePayoutMode,
    pastDebtTotal,
    currentWin,
    currentRemaining,
    dueNowAmount,
    dueNextRoundAmount,
    memberNetForBank: -dueNowAmount,
    dueNowLabel,
    dueNowColor,
  };
}

export function formatPostAnnouncementPaymentText(summary: PostAnnouncementPaymentSummary | null): string {
  if (!summary) return '';
  const lines: string[] = [];
  if (summary.hasPastDebt) {
    lines.push(`- ยอดชำระงวดนี้: ${summary.dueNowLabel} (หนี้เก่า ฿${summary.pastDebtTotal.toLocaleString('th-TH')} - รางวัล ฿${summary.currentWin.toLocaleString('th-TH')})`);
    lines.push(`- ยอดชำระงวดหน้า: ฿${(summary.dueNextRoundAmount ?? 0).toLocaleString('th-TH')}`);
  } else if (summary.payoutMode === 'prize') {
    lines.push(`- ยอดชำระงวดนี้: ${summary.dueNowLabel}`);
    lines.push(`- ยอดชำระงวดหน้า: ฿${(summary.dueNextRoundAmount ?? 0).toLocaleString('th-TH')}`);
  } else {
    lines.push(`- ยอดชำระงวดนี้: ${summary.dueNowLabel}`);
  }
  return lines.join('\n');
}

export function buildPostAnnouncementPaymentFlexContents(summary: PostAnnouncementPaymentSummary | null): any[] {
  if (!summary) return [];

  const rows: any[] = [
    {
      type: 'separator',
      margin: 'md',
      color: '#e2e8f0',
    },
    {
      type: 'box',
      layout: 'horizontal',
      margin: 'md',
      contents: [
        {
          type: 'text',
          text: 'ยอดชำระงวดนี้:',
          size: 'sm',
          weight: 'bold',
          color: '#0f172a',
          flex: 5,
          wrap: true,
        },
        {
          type: 'text',
          text: summary.dueNowLabel,
          size: 'sm',
          weight: 'bold',
          color: summary.dueNowColor,
          align: 'end',
          flex: 6,
          wrap: true,
        },
      ],
    },
  ];

  if (summary.hasPastDebt) {
    rows.push({
      type: 'text',
      text: `(หนี้ค้างเก่า ฿${summary.pastDebtTotal.toLocaleString('th-TH')} − รางวัลงวดนี้ ฿${summary.currentWin.toLocaleString('th-TH')})`,
      size: 'xxs',
      color: '#64748b',
      margin: 'xs',
      wrap: true,
    });
  } else if (summary.payoutMode === 'prize') {
    rows.push({
      type: 'text',
      text: `(โหมดจ่ายรางวัล: เจ้ามือโอนเงินรางวัลให้สมาชิก)`,
      size: 'xxs',
      color: '#64748b',
      margin: 'xs',
      wrap: true,
    });
  }

  if (summary.dueNextRoundAmount !== null) {
    rows.push({
      type: 'box',
      layout: 'horizontal',
      margin: 'sm',
      contents: [
        {
          type: 'text',
          text: 'ยอดชำระงวดหน้า:',
          size: 'sm',
          color: '#475569',
          flex: 5,
          wrap: true,
        },
        {
          type: 'text',
          text: `฿${summary.dueNextRoundAmount.toLocaleString('th-TH')}`,
          size: 'sm',
          weight: 'bold',
          color: '#1e293b',
          align: 'end',
          flex: 6,
          wrap: true,
        },
      ],
    });
  }

  return rows;
}

export function buildPayoutModeQuickReplyItems(baseCommand: string): any[] {
  const base = String(baseCommand || '').trim();
  if (!base) return [];
  return [
    {
      type: 'action',
      action: {
        type: 'message',
        label: '🏆 รับเฉพาะรางวัล',
        text: `${base} รับเฉพาะรางวัล`,
      },
    },
    {
      type: 'action',
      action: {
        type: 'message',
        label: '💰 ชำระสุทธิ',
        text: `${base} ชำระสุทธิ`,
      },
    },
    {
      type: 'action',
      action: {
        type: 'message',
        label: '❌ ยกเลิก',
        text: '/ยกเลิกโหมด',
      },
    },
  ];
}

export function extractBankFlagFromParam(rawParam: string): {
  cleanedParam: string;
  showDealerBank: boolean;
  payoutMode: PayoutDisplayMode;
  hasExplicitPayoutMode: boolean;
} {
  let working = String(rawParam || '').trim();
  let showDealerBank = false;
  let payoutMode: PayoutDisplayMode = 'net';
  let hasExplicitPayoutMode = false;

  // Peel trailing flags in any order: รับเฉพาะรางวัล | จ่ายเงินรางวัล | จ่ายรางวัล | ชำระสุทธิ | ชำระยอดสุทธิ | จ่ายยอดสุทธิ | บช | บัญชี
  for (let i = 0; i < 3; i++) {
    const prizeM = working.match(/^(.*?)(?:^|\s+)(?:รับเฉพาะรางวัล|จ่ายเงินรางวัล|จ่ายรางวัล)$/);
    if (prizeM) {
      working = (prizeM[1] || '').trim();
      payoutMode = 'prize';
      hasExplicitPayoutMode = true;
      continue;
    }
    const netM = working.match(/^(.*?)(?:^|\s+)(?:ชำระสุทธิ|ชำระยอดสุทธิ|จ่ายยอดสุทธิ)$/);
    if (netM) {
      working = (netM[1] || '').trim();
      payoutMode = 'net';
      hasExplicitPayoutMode = true;
      continue;
    }
    const bankM = working.match(/^(.*?)(?:^|\s+)(?:บช\.?|บัญชี)$/);
    if (bankM) {
      working = (bankM[1] || '').trim();
      showDealerBank = true;
      continue;
    }
    break;
  }

  return {
    cleanedParam: working,
    showDealerBank,
    payoutMode,
    hasExplicitPayoutMode,
  };
}

export function formatTransferBankText(bank: TransferBankInfo | null): string {
  if (!bank) return '';
  const parts = [bank.title];
  const bankLine = bank.bankName ? `${bank.bankName} ${bank.bankAccount}` : bank.bankAccount;
  parts.push(bankLine);
  if (bank.accountName) {
    parts.push(`ชื่อบัญชี: ${bank.accountName}`);
  }
  return parts.join('\n');
}

export function buildTransferBankFlexContents(bank: TransferBankInfo | null): any[] {
  if (!bank) return [];
  const isPayDealer = bank.direction === 'member_to_dealer';
  const bgColor = isPayDealer ? '#fef2f2' : '#ecfdf5';
  const accentColor = isPayDealer ? '#b91c1c' : '#047857';
  const bankLine = bank.bankName ? `${bank.bankName}  ${bank.bankAccount}` : bank.bankAccount;

  const boxContents: any[] = [
    {
      type: 'text',
      text: bank.title,
      size: 'xs',
      weight: 'bold',
      color: accentColor,
      wrap: true,
    },
    {
      type: 'text',
      text: bankLine,
      size: 'sm',
      weight: 'bold',
      color: '#0f172a',
      margin: 'xs',
      wrap: true,
    },
  ];

  if (bank.accountName) {
    boxContents.push({
      type: 'text',
      text: `ชื่อบัญชี: ${bank.accountName}`,
      size: 'xs',
      color: '#475569',
      margin: 'xs',
      wrap: true,
    });
  }

  const cleanedAccount = String(bank.bankAccount || '').trim();
  if (cleanedAccount) {
    boxContents.push({
      type: 'button',
      style: 'primary',
      height: 'sm',
      margin: 'md',
      color: accentColor,
      action: {
        type: 'clipboard',
        label: '📋 คัดลอกเลขบัญชี',
        clipboardText: cleanedAccount,
      },
    });
  }

  return [
    {
      type: 'separator',
      margin: 'md',
      color: '#e2e8f0',
    },
    {
      type: 'box',
      layout: 'vertical',
      margin: 'md',
      backgroundColor: bgColor,
      cornerRadius: 'md',
      paddingAll: 'md',
      contents: boxContents,
    },
  ];
}

export function appendBankAccountCopyMessage(
  payload: Record<string, any> | Array<string | Record<string, any>>,
  bankAccount?: string | null
): Record<string, any> | Array<string | Record<string, any>> {
  const cleaned = String(bankAccount || '').trim();
  if (!cleaned) return payload;
  const copyMessage = { type: 'text', text: cleaned };
  if (Array.isArray(payload)) {
    return [...payload, copyMessage];
  }
  return [payload, copyMessage];
}
