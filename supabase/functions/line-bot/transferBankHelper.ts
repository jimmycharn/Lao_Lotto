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

/**
 * Fetches membership + bank account rows from Supabase and resolves the transfer bank account.
 */
export async function fetchTransferBankAccount(
  supabase: any,
  params: { dealerId?: string | null; memberUserId?: string | null; memberNet: number }
): Promise<TransferBankInfo | null> {
  const { dealerId, memberUserId, memberNet } = params;
  if (!dealerId || !memberUserId || !Number.isFinite(memberNet) || memberNet === 0) {
    return null;
  }

  try {
    const { data: membership } = await supabase
      .from('user_dealer_memberships')
      .select('assigned_bank_account_id, member_bank_account_id')
      .eq('dealer_id', dealerId)
      .eq('user_id', memberUserId)
      .maybeSingle();

    if (memberNet < 0) {
      const { data: dealerBanks } = await supabase
        .from('dealer_bank_accounts')
        .select('id, bank_name, bank_account, account_name, is_default')
        .eq('dealer_id', dealerId)
        .order('is_default', { ascending: false })
        .order('created_at', { ascending: true });

      return selectTransferBankAccount({
        memberNet,
        assignedDealerBankId: membership?.assigned_bank_account_id || null,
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

    return selectTransferBankAccount({
      memberNet,
      assignedMemberBankId: membership?.member_bank_account_id || null,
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

export function extractBankFlagFromParam(rawParam: string): { cleanedParam: string; showDealerBank: boolean } {
  const trimmed = String(rawParam || '').trim();
  const m = trimmed.match(/^(.*?)(?:^|\s+)(?:บช\.?|บัญชี)$/);
  if (!m) {
    return { cleanedParam: trimmed, showDealerBank: false };
  }
  return {
    cleanedParam: (m[1] || '').trim(),
    showDealerBank: true,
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
