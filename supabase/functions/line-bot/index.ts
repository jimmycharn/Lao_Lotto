import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.89.0"
import { encode as encodeBase64 } from "https://deno.land/std@0.168.0/encoding/base64.ts"
import { parseMultiLinePaste, ParsedBet, getPermutations, getUnique3DigitPermsFrom4, getUnique3DigitPermsFrom5, extractBuyerNote } from "./pasteParser.ts"
import { buildBetItems, calculateScenarios, greedyRecommendations } from "./layoffCalculator.ts"
import { convertAndMergeTodItems } from "./layoffTodConverter.ts"
import { isMemberCodeParam, matchMembersByCode, parseRoundDateParam, parseMemberAndRoundDateParam, extractSessionNumber } from "./memberCode.ts"
import { resolveActiveRoundWindow, wasJobCreatedInWindow } from "./autoCreateWindow.ts"
import { isMalayLotteryType, extractMalay4DLines, formatMalayWinningBillLines } from "./malay4dParser.ts"
import { parseWinningNumbers, getWinningNumberFormatHelp, isRoundOpenBeforeCloseTime } from "./winningNumbers.ts"
import { isConversationMessage } from "./conversationHelper.ts"
import { buildMemberResultFlexBubble } from "./memberResultFlex.ts"
import {
  fetchTransferBankAccount,
  extractBankFlagFromParam,
  formatTransferBankText,
  buildTransferBankFlexContents
} from "./transferBankHelper.ts"
import {
  parseMemberBankCommand,
  normalizeBankAccountDigits,
  buildDeleteBankConfirmQuickReply,
  formatMemberBankListText,
  ADD_BANK_HELP_TEXT
} from "./memberBankCommandHelper.ts"
import { calculateFallbackSubmissionWin } from "./payoutLimitHelper.ts"
import {
  ADMIN_GROUP_ONLY_MESSAGE,
  isWinningBillsCommandAllowedInMemberGroup,
  shouldBlockAdminCommandInMemberGroup
} from "./groupScopeHelper.ts"
import { PDFDocument, rgb } from "npm:pdf-lib@1.17.1"
import fontkit from "npm:@pdf-lib/fontkit@0.0.4"
import {
  validateSlipTolerance,
  calculateImmediateDebt,
  formatSlipSettlementLineMessage,
  getRoundCloseDate,
  allocateCrossRoundOffset,
  extractSlipTransferDetails,
  getSlipDestinationAccountNote,
  calculateMemberPastDebts,
  calculateImmediateModeDebt,
  allocateImmediateSettlement,
  calculateCrossRoundModeDebt,
  evaluateAutoSettlementCandidate
} from "./slipSettlementHelper.ts"
import {
  fetchLineMessageImage,
  verifySlipWithSlipOk,
  isReceiverMatchingDealer,
  isSlipReceiverMismatch
} from "./slipOkClient.ts"
import {
  calculateLayoffSummaries,
  generateLayoffSummaryFlex,
  generateTargetedLayoffSummaryFlex,
  formatLayoffWinningBetsMessage,
  parseLayoffCommand,
  checkLayoffAuthorization
} from "./layoffSummaryHelper.ts"
import {
  parseBindAssistantCommand,
  parseUnbindAssistantCommand,
  parseListAssistantsCommand,
  parseAutoRegisterCommand,
  formatAssistantBillNote,
  canAssistantRunCommand,
  canAssistantCancelBill,
  isLineUserIdFormat
} from "./assistantHelper.ts"
import {
  parseOnboardingPostback,
  canActorActOnOnboarding,
  isValidEmailAddress,
  extractMemberRefCandidate,
  generateReadablePassword,
  normalizeOnboardingChoiceText,
  selectMatchingOnboardingState,
  buildOnboardingChoiceMessage,
  buildAwaitingEmailMessage,
  buildAwaitingPrimaryRefMessage,
  buildNewAccountWelcomeMessage,
  buildAssistantWelcomeMessage,
  buildExistingMemberWelcomeMessage,
  type OnboardingAction,
  type OnboardingStateRecord,
} from "./onboardingHelper.ts"



import {
  DEFAULT_INACTIVE_ROUND_MESSAGE,
  getMemberTempAccessStatus,
  resolveLineBotBetRound
} from "./inactiveNoticeHelper.ts"
import {
  isSinglePrimaryGroup,
  parseTotalShortcutCommand,
  resolveSinglePrimarySender,
  resolveStaffRepresentativeProfileId,
  formatGroupAssistantBillNote,
  buildSinglePrimaryNeedEmailMessage,
  buildSinglePrimaryPrimaryCreatedMessage,
  buildSinglePrimaryAutoAssistantWelcomeMessage,
  resolveGroupPoyDisplay,
  shouldAutoStartSinglePrimaryEmailOnboarding,
  type GroupAssistantMeta,
} from "./groupPrimaryHelper.ts"
import {
  evaluateBillCancelEligibility,
  formatCancelDeniedMessage,
} from "./cancelWindowHelper.ts"



const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const LOTTERY_TYPE_NAMES: Record<string, string> = {
  thai: 'หวยไทย',
  lao: 'หวยลาว',
  hanoi: 'หวยฮานอย',
  malay_magnum: 'หวยมาเลย์ Magnum',
  malay_toto: 'หวยมาเลย์ Toto',
  malay_damacai: 'หวยมาเลย์ Da Ma Cai',
  stock: 'หวยหุ้น',
  yeekee: 'หวยยี่กี',
  other: 'หวยอื่นๆ',
  lao_extra: 'หวยลาวพิเศษ',
  lao_vip: 'หวยลาว VIP'
}

const LINE_CHANNEL_SECRET = (Deno.env.get('LINE_CHANNEL_SECRET') || '').trim().replace(/^["']|["']$/g, '')
const LINE_CHANNEL_ACCESS_TOKEN = (Deno.env.get('LINE_CHANNEL_ACCESS_TOKEN') || '').trim().replace(/^["']|["']$/g, '')
const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || ''
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || ''

// Initialize Supabase client with Service Role Key to bypass RLS for bot actions
const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)

function getLimitLookupBetType(betType: string): string {
  const ALIAS_MAP: Record<string, string> = {
    'front_top_1': 'pak_top',
    'middle_top_1': 'pak_top',
    'back_top_1': 'pak_top',
    'front_bottom_1': 'pak_bottom',
    'back_bottom_1': 'pak_bottom',
    '2_spread': '2_center',
    '2_tang': '2_center',
    '2_teng': '2_run',
    '2_have': '2_run',
    '2_back': '2_top',
    '2_front_single': '2_front',
    '4_set': '4_top'
  };
  return ALIAS_MAP[betType] || betType;
}

// Bet types where digit order doesn't matter (mirrors web app PERMUTATION_BET_TYPES)
const PERMUTATION_BET_TYPES = ['2_run', '2_spread', '3_tod', '3_tod_single', '4_tod', '4_float', '5_float'];

// Normalize number by sorting digits for permutation bet types (mirrors web app normalizeNumber)
function normalizeNumber(numbers: string, betType: string): string {
  if (PERMUTATION_BET_TYPES.includes(betType)) {
    return numbers.split('').sort().join('');
  }
  return numbers;
}

// Default per-number limits per lottery type (mirrors web app getDefaultLimitsForType)
const DEFAULT_MALAY_LIMITS: Record<string, number> = {
  '4_a1': 500, '4_b1': 500, '4_c1': 500, '4_small': 500, '4_big': 500,
  run_top: 5000, run_bottom: 5000, pak_top: 3000, pak_bottom: 3000,
  '2_top': 1000, '2_front': 1000, '2_center': 1000, '2_run': 1000, '2_bottom': 1000,
  '3_top': 500, '3_tod': 1000, '4_float': 1000, '5_float': 1000
};
const DEFAULT_TYPE_LIMITS: Record<string, Record<string, number>> = {
  thai: { run_top: 5000, run_bottom: 5000, pak_top: 3000, pak_bottom: 3000, '2_top': 1000, '2_front': 1000, '2_center': 1000, '2_run': 1000, '2_bottom': 1000, '3_top': 500, '3_tod': 1000, '3_bottom': 1000, '4_float': 1000, '5_float': 1000 },
  lao: { '4_set': 1, '3_set': 1, run_top: 5000, run_bottom: 5000, pak_top: 3000, pak_bottom: 3000, '2_top': 1000, '2_front': 1000, '2_center': 1000, '2_run': 1000, '2_bottom': 1000, '3_top': 120, '3_tod': 1000, '4_float': 1000, '5_float': 1000 },
  hanoi: { '4_set': 1, '3_set': 2, run_top: 5000, run_bottom: 5000, pak_top: 5000, pak_bottom: 5000, '2_top': 1000, '2_front': 1000, '2_center': 1000, '2_run': 1000, '2_bottom': 1000, '3_top': 500, '3_tod': 500, '4_float': 200, '5_float': 100 },
  stock: { '2_top': 1000, '2_bottom': 1000 },
  malay_magnum: DEFAULT_MALAY_LIMITS,
  malay_toto: DEFAULT_MALAY_LIMITS,
  malay_damacai: DEFAULT_MALAY_LIMITS
};

function isRateLimitDefault(limit: any): boolean {
  if (!limit) return false;
  const isRate = limit.limit_type === 'rate_limit' || limit.time_condition?.is_rate_limit === true;
  const isDef = limit.use_default_limit === true ||
    limit.time_condition?.use_default_limit === true ||
    (limit.limit_type !== 'blocked' && Number(limit.max_amount) === 0);
  return Boolean((isRate && isDef) || (limit.limit_type !== 'blocked' && Number(limit.max_amount) === 0 && Number(limit.payout_percent) < 100));
}

async function fetchAllRows(
  queryBuilder: (from: number, to: number) => any,
  pageSize = 1000
): Promise<{ data: any[] | null; error: any }> {
  let allData: any[] = [];
  let from = 0;
  let hasMore = true;

  while (hasMore) {
    const to = from + pageSize - 1;
    const { data, error } = await queryBuilder(from, to);

    if (error) {
      return { data: allData.length > 0 ? allData : null, error };
    }

    if (data && data.length > 0) {
      allData = allData.concat(data);
      if (data.length < pageSize) {
        hasMore = false;
      } else {
        from += pageSize;
      }
    } else {
      hasMore = false;
    }
  }

  return { data: allData, error: null };
}

let cachedFontBytes: Uint8Array | null = null;
async function getNotoSansThaiFontBytes(): Promise<Uint8Array> {
  if (cachedFontBytes) return cachedFontBytes;
  const fontUrl = "https://raw.githubusercontent.com/google/fonts/main/ofl/sarabun/Sarabun-Regular.ttf";
  const res = await fetch(fontUrl);
  if (!res.ok) {
    throw new Error(`Failed to fetch Sarabun font from Google Fonts. Status: ${res.statusText}`);
  }
  const arr = await res.arrayBuffer();
  cachedFontBytes = new Uint8Array(arr);
  return cachedFontBytes;
}

interface PDFItem {
  numbers: string;
  amountText: string;
}

interface PDFCategory {
  label: string;
  items: PDFItem[];
}

async function generateReportPDF(
  title: string,
  dateStr: string,
  categories: PDFCategory[],
  grandTotalText: string
): Promise<Uint8Array> {
  const fontBytes = await getNotoSansThaiFontBytes();
  const pdfDoc = await PDFDocument.create();
  pdfDoc.registerFontkit(fontkit);
  const font = await pdfDoc.embedFont(fontBytes);

  let page = pdfDoc.addPage([595.28, 841.89]); // A4
  const { width, height } = page.getSize();
  
  let currentY = height - 50; // Top margin
  
  // Header
  // Top accent bar (dark navy)
  page.drawRectangle({
    x: 40,
    y: currentY - 8,
    width: 515,
    height: 8,
    color: rgb(0.12, 0.23, 0.35),
  });
  currentY -= 20;

  // Title
  page.drawText(title, {
    x: 40,
    y: currentY - 18,
    size: 18,
    font,
    color: rgb(0.12, 0.23, 0.35),
  });
  currentY -= 25;

  // Date
  if (dateStr) {
    page.drawText(dateStr, {
      x: 40,
      y: currentY - 12,
      size: 11,
      font,
      color: rgb(0.4, 0.4, 0.4),
    });
    currentY -= 18;
  }

  // Grand Total
  page.drawText(grandTotalText, {
    x: 40,
    y: currentY - 14,
    size: 13,
    font,
    color: rgb(0.12, 0.23, 0.35),
  });
  currentY -= 22;

  // Divider
  page.drawLine({
    start: { x: 40, y: currentY },
    end: { x: 555, y: currentY },
    thickness: 1,
    color: rgb(0.8, 0.8, 0.8),
  });
  currentY -= 15;

  // Render categories
  for (const cat of categories) {
    if (cat.items.length === 0) continue;

    // Check if we need a new page for category header
    if (currentY - 40 < 50) {
      page = pdfDoc.addPage([595.28, 841.89]);
      currentY = height - 50;
    }

    // Category Header Box
    page.drawRectangle({
      x: 40,
      y: currentY - 22,
      width: 515,
      height: 22,
      color: rgb(0.92, 0.94, 0.96),
    });
    // Category Label
    page.drawText(cat.label, {
      x: 48,
      y: currentY - 16,
      size: 11,
      font,
      color: rgb(0.12, 0.23, 0.35),
    });
    currentY -= 30;

    // Grid Layout for items (4 columns)
    const colWidth = 128;
    const rowHeight = 18;
    
    // Group items into rows of 4
    for (let i = 0; i < cat.items.length; i += 4) {
      // Check space for row
      if (currentY - rowHeight < 50) {
        page = pdfDoc.addPage([595.28, 841.89]);
        currentY = height - 50;
      }

      // Draw up to 4 items in this row
      for (let c = 0; c < 4; c++) {
        const itemIdx = i + c;
        if (itemIdx >= cat.items.length) break;
        const item = cat.items[itemIdx];
        const xPos = 40 + c * colWidth;
        page.drawText(`${item.numbers}=${item.amountText}`, {
          x: xPos,
          y: currentY - 12,
          size: 10,
          font,
          color: rgb(0.2, 0.2, 0.2),
        });
      }
      currentY -= rowHeight;
    }
    
    currentY -= 10; // Extra spacing after category
  }

  // Draw Page Numbers at the end
  const pages = pdfDoc.getPages();
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    p.drawText(`หน้า ${i + 1} จาก ${pages.length}`, {
      x: 270,
      y: 25,
      size: 9,
      font,
      color: rgb(0.5, 0.5, 0.5),
    });
  }

  return await pdfDoc.save();
}

async function uploadPDFToStorage(pdfBytes: Uint8Array, fileName: string): Promise<string> {
  // Ensure bucket exists
  try {
    const { data: bucket, error: bucketError } = await supabase.storage.getBucket('reports');
    if (bucketError || !bucket) {
      await supabase.storage.createBucket('reports', { public: false });
    }
  } catch (e) {
    console.warn("Error checking/creating reports bucket, proceeding with upload:", e);
  }

  // Upload to Supabase storage 'reports' bucket
  const { data, error } = await supabase.storage
    .from('reports')
    .upload(fileName, pdfBytes, {
      contentType: 'application/pdf',
      upsert: true,
    });

  if (error) {
    throw new Error(`Storage upload failed: ${error.message}`);
  }

  // Create signed URL valid for 24 hours (86,400 seconds)
  const { data: signData, error: signError } = await supabase.storage
    .from('reports')
    .createSignedUrl(fileName, 86400);

  if (signError) {
    throw new Error(`Failed to create signed URL: ${signError.message}`);
  }

  return signData.signedUrl;
}


// Helper: Format YYYY-MM-DD to DD-MM-YYYY (Buddhist Era)
function formatToThaiBudDate(dateStr: string | null | undefined): string {
  if (!dateStr) return '';
  const match = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) {
    const y = parseInt(match[1]);
    const m = match[2];
    const d = match[3];
    const thYear = y + 543;
    return `${d}-${m}-${thYear}`;
  }
  return dateStr;
}

// Helper: Parse lottery type in Thai or English
function parseLotteryType(input: string): string | null {
  const clean = input.trim().toLowerCase().replace(/\s+/g, '');
  if (clean === 'ไทย' || clean === 'หวยไทย' || clean === 'thai' || clean === 'th') return 'thai';
  if (clean === 'ลาว' || clean === 'หวยลาว' || clean === 'lao' || clean === 'la') return 'lao';
  if (clean === 'ฮานอย' || clean === 'หวยฮานอย' || clean === 'hanoi' || clean === 'vn') return 'hanoi';
  if (clean === 'มาเลย์' || clean === 'หวยมาเลย์' || clean === 'แม็กนั่ม' || clean === 'magnum' || clean === 'magnum4d' || clean === 'malay_magnum' || clean === 'malay') return 'malay_magnum';
  if (clean === 'โตโต้' || clean === 'มาเลย์โตโต้' || clean === 'toto' || clean === 'sportstoto' || clean === 'malay_toto') return 'malay_toto';
  if (clean === 'ดามาชัย' || clean === 'มาเลย์ดามาชัย' || clean === 'damacai' || clean === 'malay_damacai') return 'malay_damacai';
  if (clean === 'หุ้น' || clean === 'หวยหุ้น' || clean === 'stock') return 'stock';
  if (clean === 'ยี่กี' || clean === 'ยี่กี่' || clean === 'หวยยี่กี' || clean === 'หวยยี่กี่' || clean === 'yeekee' || clean === 'yk') return 'yeekee';
  return null;
}

// Helper: Get ISO string with Bangkok timezone offset (+07:00) for a given date and time string
function getBangkokISOString(date: Date, timeStr: string): string {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const parts = formatter.formatToParts(date);
  const year = parts.find(p => p.type === 'year')?.value;
  const month = parts.find(p => p.type === 'month')?.value;
  const day = parts.find(p => p.type === 'day')?.value;

  return `${year}-${month}-${day}T${timeStr}:00+07:00`;
}

// Helper: Get Bangkok date string (YYYY-MM-DD)
function getBangkokDateString(date: Date): string {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const parts = formatter.formatToParts(date);
  const year = parts.find(p => p.type === 'year')?.value;
  const month = parts.find(p => p.type === 'month')?.value;
  const day = parts.find(p => p.type === 'day')?.value;
  return `${year}-${month}-${day}`;
}

// Helper: Parse Thai BE or Western AD date/time line into a Bangkok ISO string
function parseThaiOrWesternDateTimeToBangkokISO(str: string, defaultTimeStr = '00:00'): string | null {
  // Strip trailing comments (anything after a space or parenthesis)
  const firstToken = str.trim().split(/[\s(]+/)[0].trim();
  
  if (!firstToken) return null;

  const timeRegex = /(\d{1,2})[\.:](\d{2})$/;
  const timeMatch = firstToken.match(timeRegex);
  
  let timeStr = defaultTimeStr;
  let datePart = firstToken;

  if (timeMatch) {
    const hours = timeMatch[1].padStart(2, '0');
    const minutes = timeMatch[2];
    timeStr = `${hours}:${minutes}`;
    datePart = firstToken.slice(0, timeMatch.index).trim();
    if (datePart.endsWith('/') || datePart.endsWith('@')) {
      datePart = datePart.slice(0, -1).trim();
    }
  }

  const dateRegex = /^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})$/;
  const dateMatch = datePart.match(dateRegex);
  if (!dateMatch) return null;

  const day = parseInt(dateMatch[1]);
  const month = parseInt(dateMatch[2]);
  let year = parseInt(dateMatch[3]);

  if (year >= 2400) {
    year = year - 543;
  } else if (year < 100) {
    if (year > 50) {
      // 2-digit BE year (e.g. 69 -> BE 2569 -> AD 2026)
      year = 2500 + year - 543;
    } else {
      // 2-digit AD year (e.g. 26 -> AD 2026)
      year = 2000 + year;
    }
  }

  const yyyy = String(year);
  const mm = String(month).padStart(2, '0');
  const dd = String(day).padStart(2, '0');

  return `${yyyy}-${mm}-${dd}T${timeStr}:00+07:00`;
}

// Helper: Get round display date in Buddhist Era (using close_time/end date if available, otherwise round_date)
function getRoundDisplayDate(round: any, useSlash = false): string {
  if (!round) return '';
  const separator = useSlash ? '/' : '-';
  const targetTime = round.close_time || round.round_date;
  if (!targetTime) return '';
  
  if (targetTime.includes('T') || (targetTime.includes('-') && targetTime.includes(':'))) {
    try {
      const dateObj = new Date(targetTime);
      const day = dateObj.toLocaleDateString('en-US', { day: '2-digit', timeZone: 'Asia/Bangkok' });
      const month = dateObj.toLocaleDateString('en-US', { month: '2-digit', timeZone: 'Asia/Bangkok' });
      const year = dateObj.toLocaleDateString('en-US', { year: 'numeric', timeZone: 'Asia/Bangkok' });
      const thYear = parseInt(year) + 543;
      return `${day}${separator}${month}${separator}${thYear}`;
    } catch (e) {
      console.error('getRoundDisplayDate parsing error:', e);
    }
  }
  
  const match = targetTime.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) {
    const y = parseInt(match[1]);
    const m = match[2];
    const d = match[3];
    const thYear = y + 543;
    return `${d}${separator}${m}${separator}${thYear}`;
  }
  return targetTime;
}

// Lottery types that use the 4-digit-set ("4_set") betting mechanic, i.e. lao/hanoi style
const LAO_HANOI_STYLE_TYPES = new Set(['lao', 'hanoi', 'lao_extra', 'lao_vip']);

const DEFAULT_OPEN_NOTIFY_LAO_HANOI =
  `📢 ประกาศจากเภา:\n` +
  `📢 เปิดรับแทง: [ประเภทหวย]\n` +
  `📅 งวดวันที่: [งวดวันที่]\n` +
  `--------------------------\n` +
  `⚠️ ถ้ามีตัวปิดและติดมาจะจ่ายครึ่ง ตัวไหนมามากเกินไป คืนได้ตลอดเวลา\n` +
  `✍️ ให้ตรวจสอบโพยทุกครั้งที่บอทรับ ได้เสียกันตามที่บอทรับ ตรวจสอบและยกเลิกได้ตามเวลา\n` +
  `เลข 4 ตัวชุด ที่ส่งหลัง [เวลาปิดงวด-30 นาที] บอทจะคืนเลขตัวที่เกิน ส่วนเลขอื่นๆรับถึง [เวลาปิดงวด] \n` +
  `⏰ เปิดรับแทงตั้งแต่บัดนี้ จนถึง [วันที่ปิดงวด] เวลา [เวลาปิดงวด]\n` +
  `--------------------------\n` +
  `🎉 ขอให้ทุกท่านโชคดีมีชัยกับการเสี่ยงดวงงวดนี้กันทุกคนนะครับ`;

const DEFAULT_OPEN_NOTIFY_THAI =
  `📢 ประกาศจากเภา:\n` +
  `📢 เปิดรับแทง: [ประเภทหวย]\n` +
  `📅 งวดวันที่: [งวดวันที่]\n` +
  `--------------------------\n` +
  `⚠️ ถ้ามีตัวปิดและติดมาจะจ่ายครึ่ง ตัวไหนมามากเกินไป คืนได้ตลอดเวลา\n` +
  `✍️ ให้ตรวจสอบโพยทุกครั้งที่บอทรับ ได้เสียกันตามที่บอทรับ ตรวจสอบและยกเลิกได้ตามเวลา\n` +
  `รับเลขถึงเวลา [เวลาปิดงวด] \n` +
  `⏰ เปิดรับแทงตั้งแต่บัดนี้ จนถึง [วันที่ปิดงวด] เวลา [เวลาปิดงวด]\n` +
  `--------------------------\n` +
  `🎉 ขอให้ทุกท่านโชคดีมีชัยกับการเสี่ยงดวงงวดนี้กันทุกคนนะครับ`;

// Helper: Pick the default open-round notification template for a lottery type
function getDefaultOpenNotifyTemplate(lotteryType: string): string {
  return LAO_HANOI_STYLE_TYPES.has(lotteryType) ? DEFAULT_OPEN_NOTIFY_LAO_HANOI : DEFAULT_OPEN_NOTIFY_THAI;
}

// Helper: Replace [placeholder] tokens in a notification template with real values
function renderOpenNotifyMessage(template: string, params: Record<string, string>): string {
  let text = template;
  for (const [key, value] of Object.entries(params)) {
    text = text.split(`[${key}]`).join(value);
  }
  return text;
}

// Helper: Compute HH:MM that is `minutesToSubtract` minutes before the given date/time (Bangkok time)
function subtractMinutesToHHMM(dateStr: string, timeStr: string, minutesToSubtract: number): string {
  const dt = new Date(`${dateStr}T${timeStr}:00+07:00`);
  dt.setMinutes(dt.getMinutes() - minutesToSubtract);
  const hour = parseInt(dt.toLocaleString("en-US", { timeZone: "Asia/Bangkok", hour: "2-digit", hour12: false }), 10) % 24;
  const minute = parseInt(dt.toLocaleString("en-US", { timeZone: "Asia/Bangkok", minute: "2-digit" }), 10);
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

// Helper: Format winning numbers for display
function formatWinningNumbersForDisplay(winningNumbers: any, lotteryType: string): string {
  if (!winningNumbers) return 'ยังไม่มีผลรางวัล';
  const typeLower = lotteryType.toLowerCase();
  if (isMalayLotteryType(typeLower)) {
    const p1 = winningNumbers['prize_1'] || '-';
    const p2 = winningNumbers['prize_2'] || '-';
    const p3 = winningNumbers['prize_3'] || '-';
    return `A:${p1} | B:${p2} | C:${p3}`;
  } else if (typeLower === 'lao' || typeLower === 'hanoi') {
    return winningNumbers['4_set'] || '-';
  } else if (typeLower === 'thai') {
    const top6 = winningNumbers['6_top'] || '-';
    const bot2 = winningNumbers['2_bottom'] || '-';
    return `${top6} / ${bot2}`;
  } else if (typeLower === 'stock') {
    const top2 = winningNumbers['2_top'] || '-';
    const bot2 = winningNumbers['2_bottom'] || '-';
    return `${top2} / ${bot2}`;
  }
  return typeof winningNumbers === 'string' ? winningNumbers : JSON.stringify(winningNumbers);
}

const AUTOMATION_TYPE_RANKS: Record<string, number> = {
  'run_top': 10, 'run_bottom': 11, 'pak_top': 12, 'pak_bottom': 13,
  '2_top': 100, '2_bottom': 101, '2_front': 102, '2_center': 103, '2_run': 104,
  '3_top': 200, '3_tod': 201, '3_bottom': 202, '3_front': 203, '3_back': 204,
  '4_set': 400, '4_tod': 401, '4_float': 402, '4_a1': 410, '4_b1': 411, '4_c1': 412, '4_small': 413, '4_big': 414,
  '5_float': 450, '6_top': 500
};

async function generateIndividualSubmissionsSummaryFlex(roundId: string, lotteryType: string): Promise<{ summaryText: string; flexMessage: any }> {
  // get round
  const { data: activeRound } = await supabase
    .from('lottery_rounds')
    .select('id, round_date, close_time')
    .eq('id', roundId)
    .maybeSingle();

  if (!activeRound) {
    return { summaryText: "❌ ไม่พบรอบหวย", flexMessage: null };
  }

  // Get all submissions for this round
  let submissions = [];
  try {
    submissions = await fetchAllSubmissions(activeRound.id);
  } catch (err) {
    console.error("Error fetching submissions:", err);
  }

  const userTotals: Record<string, number> = {};
  const userComms: Record<string, number> = {};
  (submissions || []).forEach((s: any) => {
    userTotals[s.user_id] = (userTotals[s.user_id] || 0) + Number(s.amount);
    userComms[s.user_id] = (userComms[s.user_id] || 0) + Number(s.commission_amount || 0);
  });

  const activeUserIds = Object.keys(userTotals)
    .filter(uid => userTotals[uid] > 0)
    .sort((a, b) => userTotals[b] - userTotals[a]);

  if (activeUserIds.length === 0) {
    const emptyText = `👥 ยังไม่มีสมาชิกส่งเลขเข้ามาในงวดนี้ค่ะ`;
    return {
      summaryText: emptyText,
      flexMessage: {
        "type": "text",
        "text": emptyText
      }
    };
  }

  const { data: profiles, error: profErr } = await supabase
    .from('profiles')
    .select('id, full_name, line_user_id, member_code')
    .in('id', activeUserIds);

  if (profErr || !profiles) {
    return { summaryText: "❌ เกิดข้อผิดพลาดในการดึงชื่อสมาชิก", flexMessage: null };
  }

  const profilesMap: Record<string, { name: string; isLinked: boolean; memberCode: string }> = {};
  profiles.forEach((p: any) => {
    profilesMap[p.id] = {
      name: p.full_name || 'Unknown User',
      isLinked: !!p.line_user_id,
      memberCode: p.member_code || ''
    };
  });

  const typeName = LOTTERY_TYPE_NAMES[lotteryType] || lotteryType.toUpperCase();
  let summaryText = `👥 สมาชิกที่ส่งเลขแล้ว (${typeName})\nงวดวันที่: ${getRoundDisplayDate(activeRound, false)}\n`;
  summaryText += `--------------------------\n`;
  summaryText += `ชื่อ (รหัส) | ยอดส่ง | ค่าคอม | คงเหลือส่ง\n`;

  const bubbleBodyContents: any[] = [
    {
      "type": "box",
      "layout": "horizontal",
      "contents": [
        { "type": "text", "text": "ชื่อ (รหัส)", "size": "xs", "color": "#888888", "weight": "bold", "flex": 4 },
        { "type": "text", "text": "ยอดส่ง (ค่าคอม)", "size": "xs", "color": "#888888", "weight": "bold", "align": "end", "flex": 4 },
        { "type": "text", "text": "สุทธิส่ง", "size": "xs", "color": "#888888", "weight": "bold", "align": "end", "flex": 3 }
      ]
    },
    {
      "type": "separator",
      "margin": "xs",
      "color": "#e5e5e5"
    }
  ];

  let index = 1;
  let overallTotal = 0;
  let overallComm = 0;
  activeUserIds.forEach((uid) => {
    const userProf = profilesMap[uid] || { name: 'Unknown User', isLinked: false, memberCode: '' };
    const name = userProf.name;
    const total = userTotals[uid];
    const comm = userComms[uid];
    const net = total - comm;

    const roundedTotal = Math.round(total);
    const roundedComm = Math.round(comm);
    const roundedNet = Math.round(net);

    // Member code lets admins target this member unambiguously via /สรุป [รหัส]
    const codeStr = userProf.memberCode ? ` (รหัส: ${userProf.memberCode})` : '';

    summaryText += `${index}. คุณ ${name}${codeStr} | ฿${roundedTotal.toLocaleString('th-TH')} | ฿${roundedComm.toLocaleString('th-TH')} | ฿${roundedNet.toLocaleString('th-TH')}\n`;

    bubbleBodyContents.push({
      "type": "box",
      "layout": "horizontal",
      "margin": "md",
      "contents": [
        {
          "type": "box",
          "layout": "vertical",
          "flex": 4,
          "contents": [
            {
              "type": "text",
              "text": `${index}. คุณ ${name}`,
              "size": "sm",
              "color": "#333333",
              "weight": "bold",
              "wrap": true
            },
            {
              "type": "text",
              "text": userProf.memberCode ? `รหัส: ${userProf.memberCode}` : ' ',
              "size": "xxs",
              "color": "#888888"
            }
          ]
        },
        {
          "type": "box",
          "layout": "vertical",
          "flex": 4,
          "contents": [
            { "type": "text", "text": `฿${roundedTotal.toLocaleString('th-TH')}`, "size": "sm", "align": "end", "weight": "bold", "color": "#333333" },
            { "type": "text", "text": `(฿${roundedComm.toLocaleString('th-TH')})`, "size": "xs", "align": "end", "color": "#888888" }
          ]
        },
        {
          "type": "text",
          "text": `฿${roundedNet.toLocaleString('th-TH')}`,
          "size": "sm",
          "color": "#00A86B",
          "weight": "bold",
          "align": "end",
          "flex": 3
        }
      ]
    });

    overallTotal += roundedTotal;
    overallComm += roundedComm;
    index++;
  });

  const overallNet = overallTotal - overallComm;
  summaryText += `--------------------------\n`;
  summaryText += `รวมส่งเลขทั้งหมด: ${activeUserIds.length} คน\n`;
  summaryText += `💰 ยอดรวม: ฿${overallTotal.toLocaleString('th-TH')}\n`;
  summaryText += `💸 ค่าคอม: ฿${overallComm.toLocaleString('th-TH')}\n`;
  summaryText += `💵 เหลือ: ฿${overallNet.toLocaleString('th-TH')}`;

  const flexMessage = {
    "type": "flex",
    "altText": `👥 สมาชิกที่ส่งเลขแล้ว (${typeName})`,
    "contents": {
      "type": "bubble",
      "size": "mega",
      "header": {
        "type": "box",
        "layout": "vertical",
        "backgroundColor": "#4A2E80",
        "paddingAll": "lg",
        "contents": [
          {
            "type": "text",
            "text": `👥 สมาชิกที่ส่งเลขแล้ว (${typeName})`,
            "weight": "bold",
            "size": "md",
            "color": "#ffffff"
          },
          {
            "type": "text",
            "text": `งวดวันที่: ${getRoundDisplayDate(activeRound, false)}`,
            "size": "xs",
            "color": "#e1d9f0",
            "margin": "xs"
          }
        ]
      },
      "body": {
        "type": "box",
        "layout": "vertical",
        "paddingAll": "md",
        "contents": bubbleBodyContents
      },
      "footer": {
        "type": "box",
        "layout": "vertical",
        "contents": [
          {
            "type": "box",
            "layout": "vertical",
            "backgroundColor": "#f8f9fa",
            "paddingAll": "md",
            "cornerRadius": "md",
            "contents": [
              {
                "type": "box",
                "layout": "horizontal",
                "contents": [
                  { "type": "text", "text": "รวมส่งเลข:", "size": "sm", "color": "#555555" },
                  { "type": "text", "text": `${activeUserIds.length} คน`, "size": "sm", "weight": "bold", "align": "end", "color": "#333333" }
                ]
              },
              {
                "type": "box",
                "layout": "horizontal",
                "margin": "xs",
                "contents": [
                  { "type": "text", "text": "💰 ยอดรวม:", "size": "sm", "color": "#555555" },
                  { "type": "text", "text": `฿${overallTotal.toLocaleString('th-TH')}`, "size": "sm", "weight": "bold", "align": "end", "color": "#333333" }
                ]
              },
              {
                "type": "box",
                "layout": "horizontal",
                "margin": "xs",
                "contents": [
                  { "type": "text", "text": "💸 ค่าคอมรวม:", "size": "sm", "color": "#555555" },
                  { "type": "text", "text": `฿${overallComm.toLocaleString('th-TH')}`, "size": "sm", "weight": "bold", "align": "end", "color": "#666666" }
                ]
              },
              {
                "type": "separator",
                "margin": "sm",
                "color": "#dddddd"
              },
              {
                "type": "box",
                "layout": "horizontal",
                "margin": "sm",
                "contents": [
                  { "type": "text", "text": "💵 คงเหลือสุทธิ:", "size": "sm", "weight": "bold", "color": "#333333" },
                  { "type": "text", "text": `฿${overallNet.toLocaleString('th-TH')}`, "size": "sm", "weight": "bold", "align": "end", "color": "#00A86B" }
                ]
              }
            ]
          }
        ]
      }
    }
  };

  return { summaryText, flexMessage };
}

async function generateTotalNumbersSummary(roundId: string, lotteryType: string): Promise<string> {
  let submissions = [];
  try {
    submissions = await fetchAllSubmissions(roundId);
  } catch (err) {
    console.error("Error fetching submissions for generateTotalNumbersSummary:", err);
    return "❌ เกิดข้อผิดพลาดในการดึงข้อมูลรายงานเลขรวม";
  }

  const { data: roundData } = await supabase
    .from('lottery_rounds')
    .select('round_date, close_time')
    .eq('id', roundId)
    .maybeSingle();
  const roundDisplayDate = getRoundDisplayDate(roundData, false);

  const soldMap = new Map<string, Map<string, number>>();
  let grandTotal = 0;
  (submissions || []).forEach((s: any) => {
    const amt = Number(s.amount || 0);
    if (amt <= 0) return;
    if (!soldMap.has(s.bet_type)) {
      soldMap.set(s.bet_type, new Map<string, number>());
    }
    const typeMap = soldMap.get(s.bet_type)!;
    typeMap.set(s.numbers, (typeMap.get(s.numbers) || 0) + amt);
    grandTotal += amt;
  });

  const sortedTypes = Array.from(soldMap.keys()).sort((a, b) => {
    const rankA = AUTOMATION_TYPE_RANKS[a] !== undefined ? AUTOMATION_TYPE_RANKS[a] : 500;
    const rankB = AUTOMATION_TYPE_RANKS[b] !== undefined ? AUTOMATION_TYPE_RANKS[b] : 500;
    if (rankA !== rankB) return rankA - rankB;
    return a.localeCompare(b);
  });

  const LOTTERY_TYPE_NAMES: Record<string, string> = {
    lao: 'หวยลาว',
    thai: 'หวยไทย',
    hanoi: 'หวยฮานอย',
    stock: 'หวยหุ้น',
    yeekee: 'หวยยี่กี'
  };
  const typeNameInThai = LOTTERY_TYPE_NAMES[lotteryType] || `หวย${lotteryType.toUpperCase()}`;

  let summaryText = `รายงานเลขรวม (${typeNameInThai})\n`;
  if (roundDisplayDate) {
    summaryText += `งวดวันที่: ${roundDisplayDate}\n`;
  }
  summaryText += `รวมยอดรวม: ฿${grandTotal.toLocaleString('th-TH')}\n`;
  summaryText += `--------------------------\n`;

  if (soldMap.size === 0) {
    summaryText += `ยังไม่มียอดขายเข้ามาค่ะ\n`;
  } else {
    const categories: string[] = [];
    for (const type of sortedTypes) {
      const label = getThaiBetTypeLabel(type, lotteryType);
      const typeMap = soldMap.get(type)!;
      const sortedNums = Array.from(typeMap.keys()).sort((a, b) => {
        const numA = parseInt(a, 10);
        const numB = parseInt(b, 10);
        if (!isNaN(numA) && !isNaN(numB)) return numA - numB;
        return a.localeCompare(b);
      });

      const betItemsStr = sortedNums.map(num => {
        const amt = typeMap.get(num)!;
        return `${num}=${amt}`;
      }).join('\n');

      categories.push(`${label}\n${betItemsStr}`);
    }
    summaryText += categories.join('\n----------------\n') + '\n';
  }
  summaryText += `--------------------------`;
  return summaryText;
}

async function generateLayoffNumbersSummary(roundId: string, lotteryType: string, scheduleTime?: string): Promise<string> {
  const { data: transfers, error: trErr } = await supabase
    .from('bet_transfers')
    .select('bet_type, numbers, amount, status')
    .eq('round_id', roundId);

  if (trErr) {
    console.error("Error fetching transfers for generateLayoffNumbersSummary:", trErr);
    return "❌ เกิดข้อผิดพลาดในการดึงข้อมูลเลขตีออก";
  }

  const { data: roundData } = await supabase
    .from('lottery_rounds')
    .select('round_date, close_time, set_prices')
    .eq('id', roundId)
    .maybeSingle();
  const roundDisplayDate = getRoundDisplayDate(roundData, false);

  const activeTransfers = (transfers || []).filter((t: any) => t.status !== 'returned');

  const transferMap = new Map<string, Map<string, number>>();
  let grandTotal = 0;
  activeTransfers.forEach((t: any) => {
    const amt = Number(t.amount || 0);
    if (amt <= 0) return;
    if (!transferMap.has(t.bet_type)) {
      transferMap.set(t.bet_type, new Map<string, number>());
    }
    const typeMap = transferMap.get(t.bet_type)!;
    typeMap.set(t.numbers, (typeMap.get(t.numbers) || 0) + amt);
    grandTotal += amt;
  });

  const sortedTypes = Array.from(transferMap.keys()).sort((a, b) => {
    const rankA = AUTOMATION_TYPE_RANKS[a] !== undefined ? AUTOMATION_TYPE_RANKS[a] : 500;
    const rankB = AUTOMATION_TYPE_RANKS[b] !== undefined ? AUTOMATION_TYPE_RANKS[b] : 500;
    if (rankA !== rankB) return rankA - rankB;
    return a.localeCompare(b);
  });

  const LOTTERY_TYPE_NAMES: Record<string, string> = {
    lao: 'หวยลาว',
    thai: 'หวยไทย',
    hanoi: 'หวยฮานอย',
    stock: 'หวยหุ้น',
    yeekee: 'หวยยี่กี'
  };
  const typeNameInThai = LOTTERY_TYPE_NAMES[lotteryType] || `หวย${lotteryType.toUpperCase()}`;

  let summaryText = "";
  if (scheduleTime) {
    summaryText += `[ตีออก(auto): ${typeNameInThai}\nรอบเวลา: ${scheduleTime}]\n`;
  } else {
    summaryText += `เลขตีออกทั้งหมด: ${typeNameInThai}\n`;
  }
  if (roundDisplayDate) {
    summaryText += `งวดวันที่: ${roundDisplayDate}\n`;
  }

  let totalItemsCount = 0;
  transferMap.forEach((typeMap) => {
    totalItemsCount += typeMap.size;
  });

  summaryText += `ทั้งหมด (${totalItemsCount} รายการ)\n`;
  summaryText += `รวมยอดตีออก: ฿${grandTotal.toLocaleString('th-TH')}\n`;
  summaryText += `--------------------------\n`;

  const setPrice = roundData?.set_prices?.['4_top'] || roundData?.set_prices?.['4_set'] || 120;

  if (transferMap.size === 0) {
    summaryText += `ไม่มีการตีออกตัวเลขในงวดนี้ค่ะ\n`;
  } else {
    const categories: string[] = [];
    for (const type of sortedTypes) {
      const label = getThaiBetTypeLabel(type, lotteryType);
      const typeMap = transferMap.get(type)!;
      const sortedNums = Array.from(typeMap.keys()).sort((a, b) => {
        const numA = parseInt(a, 10);
        const numB = parseInt(b, 10);
        if (!isNaN(numA) && !isNaN(numB)) return numA - numB;
        return a.localeCompare(b);
      });

      const betItemsStr = sortedNums.map(num => {
        const amt = typeMap.get(num)!;
        if (type === '4_set') {
          const numSets = Math.max(1, Math.floor(amt / setPrice));
          return `${num}= (${numSets} ชุด)`;
        }
        return `${num}=${amt}`;
      }).join('\n');

      categories.push(`${label}\n${betItemsStr}`);
    }
    summaryText += categories.join('\n----------------\n') + '\n';
  }
  summaryText += `--------------------------`;
  return summaryText;
}

async function generateRemainingNumbersSummary(roundId: string, lotteryType: string): Promise<string> {
  let submissions = [];
  try {
    submissions = await fetchAllSubmissions(roundId);
  } catch (err) {
    console.error("Error fetching submissions for generateRemainingNumbersSummary:", err);
    return "❌ เกิดข้อผิดพลาดในการดึงข้อมูลรายงานเลขเหลือ";
  }

  const { data: roundData } = await supabase
    .from('lottery_rounds')
    .select('round_date, close_time')
    .eq('id', roundId)
    .maybeSingle();
  const roundDisplayDate = getRoundDisplayDate(roundData, false);

  const { data: transfers, error: trErr } = await supabase
    .from('bet_transfers')
    .select('bet_type, numbers, amount, status')
    .eq('round_id', roundId);

  if (trErr) {
    console.error("Error fetching transfers for generateRemainingNumbersSummary:", trErr);
    return "❌ เกิดข้อผิดพลาดในการดึงข้อมูลรายงานเลขเหลือ";
  }

  const soldMap = new Map<string, Map<string, number>>();
  (submissions || []).forEach((s: any) => {
    const amt = Number(s.amount || 0);
    if (amt <= 0) return;
    if (!soldMap.has(s.bet_type)) {
      soldMap.set(s.bet_type, new Map<string, number>());
    }
    const typeMap = soldMap.get(s.bet_type)!;
    typeMap.set(s.numbers, (typeMap.get(s.numbers) || 0) + amt);
  });

  const transferMap = new Map<string, Map<string, number>>();
  const activeTransfers = (transfers || []).filter((t: any) => t.status !== 'returned');
  activeTransfers.forEach((t: any) => {
    const amt = Number(t.amount || 0);
    if (amt <= 0) return;
    if (!transferMap.has(t.bet_type)) {
      transferMap.set(t.bet_type, new Map<string, number>());
    }
    const typeMap = transferMap.get(t.bet_type)!;
    typeMap.set(t.numbers, (typeMap.get(t.numbers) || 0) + amt);
  });

  const remainingMap = new Map<string, Map<string, number>>();
  let grandRemainingTotal = 0;

  for (const [type, soldTypeMap] of soldMap.entries()) {
    const transferTypeMap = transferMap.get(type);
    for (const [num, soldAmt] of soldTypeMap.entries()) {
      const trAmt = transferTypeMap?.get(num) || 0;
      const remainingAmt = soldAmt - trAmt;
      if (remainingAmt > 0) {
         if (!remainingMap.has(type)) {
           remainingMap.set(type, new Map<string, number>());
         }
         remainingMap.get(type)!.set(num, remainingAmt);
         grandRemainingTotal += remainingAmt;
      }
    }
  }

  const sortedTypes = Array.from(remainingMap.keys()).sort((a, b) => {
    const rankA = AUTOMATION_TYPE_RANKS[a] !== undefined ? AUTOMATION_TYPE_RANKS[a] : 500;
    const rankB = AUTOMATION_TYPE_RANKS[b] !== undefined ? AUTOMATION_TYPE_RANKS[b] : 500;
    if (rankA !== rankB) return rankA - rankB;
    return a.localeCompare(b);
  });

  const LOTTERY_TYPE_NAMES: Record<string, string> = {
    lao: 'หวยลาว',
    thai: 'หวยไทย',
    hanoi: 'หวยฮานอย',
    stock: 'หวยหุ้น',
    yeekee: 'หวยยี่กี'
  };
  const typeNameInThai = LOTTERY_TYPE_NAMES[lotteryType] || `หวย${lotteryType.toUpperCase()}`;

  let summaryText = `รายงานเลขเหลือ (ถือสู้เอง) (${typeNameInThai})\n`;
  if (roundDisplayDate) {
    summaryText += `งวดวันที่: ${roundDisplayDate}\n`;
  }
  summaryText += `รวมยอดเหลือ: ฿${grandRemainingTotal.toLocaleString('th-TH')}\n`;
  summaryText += `--------------------------\n`;

  if (remainingMap.size === 0) {
    summaryText += `ไม่มีตัวเลขคงเหลือ (ถือสู้เอง) ในงวดนี้ค่ะ\n`;
  } else {
    const categories: string[] = [];
    for (const type of sortedTypes) {
      const label = getThaiBetTypeLabel(type, lotteryType);
      const typeMap = remainingMap.get(type)!;
      const sortedNums = Array.from(typeMap.keys()).sort((a, b) => {
        const numA = parseInt(a, 10);
        const numB = parseInt(b, 10);
        if (!isNaN(numA) && !isNaN(numB)) return numA - numB;
        return a.localeCompare(b);
      });

      const betItemsStr = sortedNums.map(num => {
        const amt = typeMap.get(num)!;
        return `${num}=${amt}`;
      }).join('\n');

      categories.push(`${label}\n${betItemsStr}`);
    }
    summaryText += categories.join('\n----------------\n') + '\n';
  }
  summaryText += `--------------------------`;
  return summaryText;
}

async function sendMemberResultAnnouncements(roundId: string, dealerId: string, notifyResultGroupId?: string | null): Promise<void> {
  const { data: activeRound } = await supabase
    .from('lottery_rounds')
    .select('*')
    .eq('id', roundId)
    .maybeSingle();

  if (!activeRound || !activeRound.is_result_announced) {
    console.log(`[sendMemberResultAnnouncements] Round ${roundId} not found or results not announced.`);
    return;
  }

  let redirectLineGroupId: string | null = null;
  if (notifyResultGroupId) {
    const { data: tg } = await supabase
      .from('line_groups')
      .select('line_group_id')
      .eq('id', notifyResultGroupId)
      .maybeSingle();
    if (tg?.line_group_id) {
      redirectLineGroupId = tg.line_group_id;
    }
  }

  const { data: allGroups, error: groupsErr } = await supabase
    .from('line_groups')
    .select('line_group_id')
    .eq('dealer_id', dealerId)
    .eq('lottery_type', activeRound.lottery_type)
    .eq('is_active', true);

  if (groupsErr || !allGroups || allGroups.length === 0) {
    console.log(`[sendMemberResultAnnouncements] No active line groups found for dealer ${dealerId} and type ${activeRound.lottery_type}`);
    return;
  }

  const { data: managerData } = await supabase
    .from('line_managers')
    .select('line_user_id')
    .eq('dealer_id', dealerId)
    .eq('is_active', true);
  const managerLineUserIds = new Set((managerData || []).map((m: any) => m.line_user_id));

  const roundNumberLimits = activeRound.winning_numbers
    ? await fetchActiveNumberLimits(activeRound.id)
    : [];

  for (const g of allGroups) {
    const targetGroupId = g.line_group_id;

    const { data: groupMembers, error: memErr } = await supabase
      .from('line_group_members')
      .select('user_id, line_user_id, display_name')
      .eq('line_group_id', targetGroupId);

    if (memErr || !groupMembers || groupMembers.length === 0) {
      console.log(`[sendMemberResultAnnouncements] No members found for group ${targetGroupId}: ${memErr?.message || 'unknown'}`);
      continue;
    }

    const nonManagerMembers = groupMembers.filter((m: any) => !managerLineUserIds.has(m.line_user_id));
    const memberUserIds = nonManagerMembers.map((m: any) => m.user_id).filter(Boolean);
    if (memberUserIds.length === 0) {
      console.log(`[sendMemberResultAnnouncements] No non-manager members with user_id in group ${targetGroupId}`);
      continue;
    }

    let submissions: any[] = [];
    try {
      const allSubs = await fetchAllSubmissions(activeRound.id);
      const memberSet = new Set(memberUserIds);
      submissions = allSubs.filter((s: any) => memberSet.has(s.user_id));
    } catch (err) {
      console.error(`[sendMemberResultAnnouncements] Error fetching submissions for group ${targetGroupId}:`, err);
      continue;
    }

    if (submissions.length === 0) {
      console.log(`[sendMemberResultAnnouncements] No submissions in this round for members of group ${targetGroupId}`);
      continue;
    }

    const userSummaries: Record<string, {
      userId: string;
      totalBet: number;
      totalCommission: number;
      totalWin: number;
      winCount: number;
    }> = {};

    const setPrice = activeRound.set_prices?.['4_top'] || 120;
    const isAnnounced = !!activeRound.winning_numbers;

    submissions.forEach((sub: any) => {
      const userId = sub.user_id;
      if (!userId) return;

      const amt = Number(sub.amount || 0);
      const comm = Number(sub.commission_amount || 0);

      let win = 0;
      if (isAnnounced) {
        if (sub.is_winner) {
          if (sub.bet_type === '4_set' || sub.bet_type === '4_top') {
            win = sub.prize_amount != null ? Number(sub.prize_amount) : 0;
          } else {
            win = sub.prize_amount != null ? Number(sub.prize_amount) : 0;
          }
        }
        if (win === 0) {
          const winResult = checkTransferWin(
            sub.bet_type,
            sub.numbers,
            activeRound.winning_numbers,
            activeRound.lottery_type,
            amt,
            setPrice,
            DEFAULT_4_SET_SETTINGS.prizes
          );
          if (winResult.wins) {
            win = calculateFallbackSubmissionWin({
              sub,
              basePayout: winResult.payout,
              numberLimits: roundNumberLimits
            });
          }
        }
      }

      if (!userSummaries[userId]) {
        userSummaries[userId] = {
          userId,
          totalBet: 0,
          totalCommission: 0,
          totalWin: 0,
          winCount: 0
        };
      }
      userSummaries[userId].totalBet += amt;
      userSummaries[userId].totalCommission += comm;
      userSummaries[userId].totalWin += win;
      if (sub.is_winner || win > 0) {
        userSummaries[userId].winCount++;
      }
    });

    const userIds = Object.keys(userSummaries);
    const profilesMap: Record<string, string> = {};

    if (userIds.length > 0) {
      const { data: profiles } = await supabase
        .from('profiles')
        .select('id, full_name')
        .in('id', userIds);
      (profiles || []).forEach((p: any) => {
        profilesMap[p.id] = p.full_name || 'ไม่ระบุชื่อ';
      });
    }

    const sortedUserSummaries = Object.values(userSummaries).sort((a, b) => {
      if (b.totalBet !== a.totalBet) {
        return b.totalBet - a.totalBet;
      }
      const netA = a.totalWin - (a.totalBet - a.totalCommission);
      const netB = b.totalWin - (b.totalBet - b.totalCommission);
      return netB - netA;
    });

    const winNumStr = formatWinningNumbersForDisplay(activeRound.winning_numbers, activeRound.lottery_type);

    const LOTTERY_TYPE_NAMES: Record<string, string> = {
      lao: 'หวยลาว',
      thai: 'หวยไทย',
      hanoi: 'หวยฮานอย',
      stock: 'หวยหุ้น',
      yeekee: 'หวยยี่กี'
    };
    const lotteryTypeLabel = LOTTERY_TYPE_NAMES[activeRound.lottery_type] || activeRound.lottery_type.toUpperCase();

    const bubbles = sortedUserSummaries.map((u) => {
      const userName = profilesMap[u.userId] || 'ไม่ระบุชื่อ';
      const roundedBet = Math.round(u.totalBet);
      const roundedComm = Math.round(u.totalCommission);
      const roundedRemaining = roundedBet - roundedComm;
      const roundedWin = Math.round(u.totalWin);
      const net = Math.round(u.totalWin) - (Math.round(u.totalBet) - Math.round(u.totalCommission));
      const roundedNet = Math.round(net);

      let netLabel = '';
      let netColor = '#888888';
      if (roundedNet > 0) {
        netLabel = `ต้องเก็บ ฿${roundedNet.toLocaleString('th-TH')}`;
        netColor = '#10b981';
      } else if (roundedNet < 0) {
        netLabel = `ต้องจ่าย ฿${Math.abs(roundedNet).toLocaleString('th-TH')}`;
        netColor = '#ef4444';
      } else {
        netLabel = 'เสมอ';
        netColor = '#94a3b8';
      }

      return buildMemberResultFlexBubble({
        roundDisplayDate: getRoundDisplayDate(activeRound, false),
        lotteryTypeLabel,
        winNumStr,
        userName,
        roundedBet,
        roundedComm,
        roundedRemaining,
        roundedWin,
        winCount: u.winCount,
        netLabel,
        netColor
      });
    });

    const carouselMessages: any[] = [];
    const chunkSize = 10;
    for (let i = 0; i < bubbles.length; i += chunkSize) {
      const chunk = bubbles.slice(i, i + chunkSize);
      carouselMessages.push({
        "type": "flex",
        "altText": `📊 รายงานผลได้เสียสำหรับสมาชิกในกลุ่ม (${lotteryTypeLabel})`,
        "contents": {
          "type": "carousel",
          "contents": chunk
        }
      });
    }

    const pushGroupId = redirectLineGroupId || targetGroupId;
    console.log(`[sendMemberResultAnnouncements] pushing ${carouselMessages.length} messages to group=${pushGroupId} (original=${targetGroupId})`);
    for (const msg of carouselMessages) {
      try {
        await sendLinePush(pushGroupId, msg);
      } catch (pushErr) {
        console.error(`[sendMemberResultAnnouncements] Failed push to group ${pushGroupId}:`, pushErr);
      }
    }
  }
}

// Helper: Parse report date and type params (e.g. ล/9/5/2026, ล/9/5/26, ล/9/5/69, ล/9/5/2569)
function parseReportParams(param: string): { lotteryType: string; dateStr: string } | null {
  const clean = param.replace(/\s+/g, '').toLowerCase();
  const match = clean.match(/^(ล|ท|ฮ|ห|lao|thai|hanoi|stock|l|t|h|s)\/(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (!match) return null;
  
  const typeChar = match[1];
  const day = parseInt(match[2], 10);
  const month = parseInt(match[3], 10);
  let year = parseInt(match[4], 10);
  
  let lotteryType = '';
  if (typeChar === 'ล' || typeChar === 'lao' || typeChar === 'l') {
    lotteryType = 'lao';
  } else if (typeChar === 'ท' || typeChar === 'thai' || typeChar === 't') {
    lotteryType = 'thai';
  } else if (typeChar === 'ฮ' || typeChar === 'hanoi' || typeChar === 'h') {
    lotteryType = 'hanoi';
  } else if (typeChar === 'ห' || typeChar === 'stock' || typeChar === 's') {
    lotteryType = 'stock';
  } else {
    return null;
  }
  
  if (year >= 2500) {
    year = year - 543;
  } else if (year >= 50 && year < 100) {
    year = (2500 + year) - 543;
  } else if (year < 50) {
    year = 2000 + year;
  }
  
  if (month < 1 || month > 12) return null;
  if (day < 1 || day > 31) return null;
  
  const yStr = year.toString();
  const mStr = month.toString().padStart(2, '0');
  const dStr = day.toString().padStart(2, '0');
  
  return { lotteryType, dateStr: `${yStr}-${mStr}-${dStr}` };
}

// Note: parseRoundDateParam is imported from ./memberCode.ts

// Helper: Extract Bangkok calendar date (YYYY-MM-DD) from a round's close_time (or round_date fallback)
function getRoundBkkDateStr(r: any): string | null {
  if (r?.close_time) {
    try {
      const dateObj = new Date(r.close_time);
      const day = dateObj.toLocaleDateString('en-US', { day: '2-digit', timeZone: 'Asia/Bangkok' });
      const month = dateObj.toLocaleDateString('en-US', { month: '2-digit', timeZone: 'Asia/Bangkok' });
      const year = dateObj.toLocaleDateString('en-US', { year: 'numeric', timeZone: 'Asia/Bangkok' });
      return `${year}-${month}-${day}`;
    } catch (e) {
      console.error('Error parsing close_time in getRoundBkkDateStr:', e);
    }
  }
  return r?.round_date || null;
}

// Helper: Find ALL rounds matching a Gregorian date string (YYYY-MM-DD), ordered by session_number / open_time ASC.
function findRoundsByDate(rounds: any[], dateStr: string): any[] {
  if (!rounds || rounds.length === 0) return [];
  const matched = rounds.filter((r: any) => {
    if (r.round_date === dateStr) return true;
    return getRoundBkkDateStr(r) === dateStr;
  });
  return matched.sort((a: any, b: any) => {
    const sa = a.session_number ?? Number.MAX_SAFE_INTEGER;
    const sb = b.session_number ?? Number.MAX_SAFE_INTEGER;
    if (sa !== sb) return sa - sb;
    const ta = new Date(a.open_time || a.created_at || 0).getTime();
    const tb = new Date(b.open_time || b.created_at || 0).getTime();
    return ta - tb;
  });
}

// Helper: Find a single round matching a date string (and optional 1-based sessionNumber for multi-round days).
// Defaults to the latest round of that day when sessionNumber is omitted.
function findRoundByDate(rounds: any[], dateStr: string, sessionNumber?: number | null): any | null {
  const matched = findRoundsByDate(rounds, dateStr);
  if (matched.length === 0) return null;
  if (sessionNumber && sessionNumber > 0) {
    const bySession = matched.find((r: any) => Number(r.session_number) === sessionNumber);
    if (bySession) return bySession;
    return matched[sessionNumber - 1] || null;
  }
  return matched[matched.length - 1];
}

// Helper: Build LINE Quick Reply buttons to switch between sessions on a multi-round day (only when >1 round exists).
function buildSessionQuickReply(
  baseCommand: string,
  sameDayRounds: any[],
  activeRoundId: string
): { items: any[] } | undefined {
  if (!sameDayRounds || sameDayRounds.length <= 1) return undefined;
  const items = sameDayRounds.slice(0, 13).map((r: any, idx: number) => {
    const num = r.session_number || (idx + 1);
    const parenMatch = typeof r.lottery_name === 'string' ? r.lottery_name.match(/\(([^)]+)\)\s*$/) : null;
    const shortSlot = parenMatch ? parenMatch[1].trim() : '';
    const marker = r.id === activeRoundId ? '✓ ' : '';
    const suffix = shortSlot && shortSlot !== `รอบ ${num}` ? ` ${shortSlot}` : '';
    const label = `${marker}รอบ ${num}${suffix}`.slice(0, 20);
    return {
      type: 'action',
      action: {
        type: 'message',
        label,
        text: `${baseCommand} #${num}`.trim()
      }
    };
  });
  return { items };
}

function attachQuickReply(
  payload: string | Record<string, any> | Array<string | Record<string, any>>,
  quickReply?: { items: any[] }
): string | Record<string, any> | Array<string | Record<string, any>> {
  if (!quickReply || !quickReply.items || quickReply.items.length === 0) return payload;
  if (typeof payload === 'string') {
    return { type: 'text', text: payload, quickReply };
  }
  if (Array.isArray(payload)) {
    if (payload.length === 0) return payload;
    const copy = [...payload];
    const last = copy[copy.length - 1];
    copy[copy.length - 1] = typeof last === 'string'
      ? { type: 'text', text: last, quickReply }
      : { ...last, quickReply };
    return copy;
  }
  return { ...payload, quickReply };
}

// Helper: Parse a month-year param (e.g. 6-69, 6-2569, 6-26, 6-2026, 6/69, 6/2026).
// Returns { month: number, year: number } or null.
function parseMonthYearParam(param: string | null | undefined): { month: number; year: number } | null {
  if (!param || typeof param !== 'string') return null;
  const clean = param.replace(/\s+/g, '');
  const match = clean.match(/^(\d{1,2})[-/](\d{2,4})$/);
  if (!match) return null;

  const month = parseInt(match[1], 10);
  let year = parseInt(match[2], 10);

  if (month < 1 || month > 12) return null;

  // Year normalization
  if (year >= 2500) {
    year = year - 543;                 // 4-digit Buddhist (2569 -> 2026)
  } else if (year >= 50 && year < 100) {
    year = (2500 + year) - 543;        // 2-digit Buddhist (69 -> 2569 -> 2026)
  } else if (year < 50) {
    year = 2000 + year;                // 2-digit Gregorian (26 -> 2026)
  }
  // 4-digit Gregorian (e.g. 2026) passes through unchanged

  return { month, year };
}

// --- LOTTERY CONSTANTS & WINNERS CHECKER FOR TRANSFER WIN CALCULATIONS ---
const DEFAULT_COMMISSIONS: Record<string, number> = {
  'run_top': 10, 'run_bottom': 10,
  'pak_top': 15, 'pak_bottom': 15,
  'front_top_1': 15, 'middle_top_1': 15, 'back_top_1': 15,
  'front_bottom_1': 15, 'back_bottom_1': 15,
  '2_top': 15, '2_front': 15, '2_center': 15, '2_spread': 15, '2_run': 15, '2_bottom': 15,
  '3_top': 30, '3_tod': 15, '3_bottom': 15, '3_front': 15, '3_back': 15,
  '4_tod': 15, '4_set': 15, '4_float': 15, '5_float': 15, '6_top': 15
};

const DEFAULT_PAYOUTS: Record<string, number> = {
  'run_top': 3, 'run_bottom': 4,
  'pak_top': 8, 'pak_bottom': 6,
  'front_top_1': 8, 'middle_top_1': 8, 'back_top_1': 8,
  'front_bottom_1': 6, 'back_bottom_1': 6,
  '2_top': 65, '2_front': 65, '2_center': 65, '2_run': 10, '2_bottom': 65,
  '3_top': 550, '3_straight': 550, '3_tod': 100, '3_tod_single': 100, '3_bottom': 135, '3_front': 100, '3_back': 135,
  '4_float': 20, '4_tod': 100, '5_float': 10, '6_top': 1000000
};

const DEFAULT_4_SET_SETTINGS = {
  commission: 25,
  prizes: {
    '4_straight_set': 100000,
    '4_tod_set': 4000,
    '3_straight_set': 30000,
    '3_tod_set': 3000,
    '2_front_set': 1000,
    '2_back_set': 1000
  }
};

const getBetSettingsKey = (betType: string, lKey: string): string => {
  const POSITION_MAP: Record<string, string> = {
    'front_top_1': 'pak_top', 'middle_top_1': 'pak_top', 'back_top_1': 'pak_top',
    'front_bottom_1': 'pak_bottom', 'back_bottom_1': 'pak_bottom',
    '2_spread': '2_center', '2_tang': '2_center',
    '2_teng': '2_run', '2_have': '2_run',
    '2_back': '2_top', '2_front_single': '2_front'
  };
  const mapped = POSITION_MAP[betType] || betType;
  if (lKey === 'lao' || lKey === 'hanoi') {
    const LAO_MAP: Record<string, string> = { '3_top': '3_straight', '3_tod': '3_tod_single' };
    return LAO_MAP[mapped] || mapped;
  }
  return mapped;
};

function calculateSubmissionCommission(
  sub: any,
  lotteryType: string,
  userSetting: any,
  round?: any
): { commission: number; rate: number; isFixed: boolean; isSet: boolean } {
  const amt = Number(sub.amount || 0);
  const lotteryKey = lotteryType === 'thai' ? 'thai' : lotteryType === 'lao' ? 'lao' : lotteryType === 'hanoi' ? 'hanoi' : 'thai';
  const settingsKey = getBetSettingsKey(sub.bet_type, lotteryKey);
  const settings = userSetting?.lottery_settings?.[lotteryKey]?.[settingsKey];

  if (sub.bet_type === '4_set' || sub.bet_type === '4_top') {
    const setPrice = settings?.setPrice || round?.set_prices?.['4_top'] || 120;
    const numSets = Math.floor(amt / setPrice);
    const commRate = settings?.commission !== undefined ? Number(settings.commission) : (DEFAULT_4_SET_SETTINGS?.commission || 25);
    return {
      commission: numSets * commRate,
      rate: commRate,
      isFixed: true,
      isSet: true
    };
  }

  if (settings?.commission !== undefined) {
    const rate = Number(settings.commission);
    const isFixed = !!settings.isFixed;
    const commission = isFixed ? rate : amt * (rate / 100);
    return {
      commission,
      rate,
      isFixed,
      isSet: false
    };
  }

  let defaultRate = DEFAULT_COMMISSIONS[sub.bet_type] ?? 15;
  if (lotteryKey === 'lao' || lotteryKey === 'hanoi') {
    const LAO_DEFAULTS: Record<string, number> = {
      'run_top': 10, 'run_bottom': 10,
      'pak_top': 20, 'pak_bottom': 20,
      '2_top': 20, '2_bottom': 20, '2_front': 20, '2_center': 20, '2_spread': 20, '2_run': 20,
      '3_top': 20, '3_tod': 20, '3_bottom': 20,
      '4_float': 20, '5_float': 20
    };
    defaultRate = LAO_DEFAULTS[sub.bet_type] !== undefined ? LAO_DEFAULTS[sub.bet_type] : 20;
  }

  return {
    commission: amt * (defaultRate / 100),
    rate: defaultRate,
    isFixed: false,
    isSet: false
  };
}

function calculate4SetPrizesDeno(betNumber: string, winningNumber: string, prizeSettings: any) {
  if (!betNumber || !winningNumber || betNumber.length !== 4 || winningNumber.length !== 4) {
    return { prizes: [], totalPrize: 0 };
  }
  const settings = prizeSettings || DEFAULT_4_SET_SETTINGS.prizes;
  const allMatchedPrizes = [];
  
  if (betNumber === winningNumber) {
    allMatchedPrizes.push({
      type: '4_straight_set',
      amount: settings['4_straight_set'] || 100000
    });
  }
  
  const betSorted = betNumber.split('').sort().join('');
  const winSorted = winningNumber.split('').sort().join('');
  if (betSorted === winSorted && betNumber !== winningNumber) {
    allMatchedPrizes.push({
      type: '4_tod_set',
      amount: settings['4_tod_set'] || 4000
    });
  }
  
  const betLast3 = betNumber.slice(1);
  const winLast3 = winningNumber.slice(1);
  if (betLast3 === winLast3) {
    allMatchedPrizes.push({
      type: '3_straight_set',
      amount: settings['3_straight_set'] || 30000
    });
  }
  
  const betLast3Sorted = betLast3.split('').sort().join('');
  const winLast3Sorted = winLast3.split('').sort().join('');
  if (betLast3Sorted === winLast3Sorted && betLast3 !== winLast3) {
    allMatchedPrizes.push({
      type: '3_tod_set',
      amount: settings['3_tod_set'] || 3000
    });
  }
  
  const betFirst2 = betNumber.slice(0, 2);
  const winFirst2 = winningNumber.slice(0, 2);
  if (betFirst2 === winFirst2) {
    allMatchedPrizes.push({
      type: '2_front_set',
      amount: settings['2_front_set'] || 1000
    });
  }
  
  const betLast2 = betNumber.slice(2);
  const winLast2 = winningNumber.slice(2);
  if (betLast2 === winLast2) {
    allMatchedPrizes.push({
      type: '2_back_set',
      amount: settings['2_back_set'] || 1000
    });
  }
  
  if (allMatchedPrizes.length === 0) {
    return { prizes: [], totalPrize: 0 };
  }
  
  allMatchedPrizes.sort((a, b) => b.amount - a.amount);
  return {
    prizes: [allMatchedPrizes[0]],
    totalPrize: allMatchedPrizes[0].amount
  };
}

function checkTransferWin(
  betType: string,
  numbers: string,
  winningNumbers: any,
  lotteryType: string,
  amount: number,
  setPrice: number,
  prizeSettings: any,
  customPayoutRate?: number
): { wins: boolean, payout: number } {
  const bt = betType;
  const num = numbers;
  
  const wn = winningNumbers;
  if (!wn) return { wins: false, payout: 0 };
  
  // Derive winning numbers
  const w4set = wn['4_set'] || '';
  const w3top = wn['3_top'] || (lotteryType !== 'thai' && w4set.length >= 3 ? w4set.slice(1) : '') || '';
  const w2top = wn['2_top'] || (lotteryType !== 'thai' && w4set.length >= 2 ? w4set.slice(2) : '') || '';
  const w2bottom = wn['2_bottom'] || (lotteryType === 'lao' && w4set.length >= 2 ? w4set.slice(0, 2) : '') || '';
  const w3topSorted = w3top.split('').sort().join('');
  
  const floatCheck = (src: string, target: string) => {
    let temp = target;
    for (const ch of src) {
      const idx = temp.indexOf(ch);
      if (idx === -1) return false;
      temp = temp.slice(0, idx) + temp.slice(idx + 1);
    }
    return true;
  };
  
  let payoutRate = (customPayoutRate !== undefined && customPayoutRate !== null && !isNaN(customPayoutRate))
    ? customPayoutRate
    : (DEFAULT_PAYOUTS[bt] || 1);
  if ((customPayoutRate === undefined || customPayoutRate === null || isNaN(customPayoutRate)) && (lotteryType === 'lao' || lotteryType === 'hanoi')) {
    if (['2_top', '2_front', '2_center', '2_spread', '2_bottom'].includes(bt)) {
      payoutRate = 70;
    }
  }
  let isWinner = false;
  let prize = 0;
  
  if (bt === 'run_top' && w3top && num.length === 1) {
    isWinner = w3top.includes(num);
  } else if (bt === 'run_bottom' && w2bottom && num.length === 1) {
    isWinner = w2bottom.includes(num);
  } else if (bt === 'front_top_1' && w3top && w3top.length === 3 && num.length === 1) {
    isWinner = num === w3top[0];
  } else if (bt === 'middle_top_1' && w3top && w3top.length === 3 && num.length === 1) {
    isWinner = num === w3top[1];
  } else if (bt === 'back_top_1' && w3top && w3top.length === 3 && num.length === 1) {
    isWinner = num === w3top[2];
  } else if (bt === 'front_bottom_1' && w2bottom && w2bottom.length === 2 && num.length === 1) {
    isWinner = num === w2bottom[0];
  } else if (bt === 'back_bottom_1' && w2bottom && w2bottom.length === 2 && num.length === 1) {
    isWinner = num === w2bottom[1];
  } else if (bt === 'pak_top' && w3top && w3top.length === 3 && num.length === 1) {
    isWinner = w3top.includes(num);
  } else if (bt === 'pak_bottom' && w2bottom && w2bottom.length === 2 && num.length === 1) {
    isWinner = w2bottom.includes(num);
  } else if (bt === '2_bottom' && w2bottom && num.length === 2) {
    isWinner = num === w2bottom;
  } else if (bt === '2_top' && w2top && num.length === 2) {
    isWinner = num === w2top;
  } else if (bt === '2_front' && w3top && w3top.length === 3 && num.length === 2) {
    isWinner = num === w3top.slice(0, 2);
  } else if ((bt === '2_center' || bt === '2_spread') && w3top && w3top.length === 3 && num.length === 2) {
    isWinner = num === (w3top[0] + w3top[2]);
  } else if (bt === '2_run' && w3top && num.length === 2) {
    isWinner = w3top.includes(num[0]) && w3top.includes(num[1]);
  } else if ((bt === '3_top' || bt === '3_straight') && w3top && num.length === 3) {
    isWinner = num === w3top;
  } else if ((bt === '3_tod' || bt === '3_tod_single') && w3top && num.length === 3) {
    isWinner = num.split('').sort().join('') === w3topSorted;
  } else if (bt === '4_float' && w3top && w3top.length === 3 && num.length === 4) {
    isWinner = floatCheck(w3top, num);
  } else if (bt === '5_float' && w3top && w3top.length === 3 && num.length === 5) {
    isWinner = floatCheck(w3top, num);
  } else if ((bt === '4_set' || bt === '4_top') && w4set && num.length === 4) {
    const { totalPrize } = calculate4SetPrizesDeno(num, w4set, prizeSettings);
    if (totalPrize > 0) {
      isWinner = true;
      prize = totalPrize;
    }
  }
  
  if (isWinner) {
    if (bt === '4_set' || bt === '4_top') {
      const numSets = Math.max(1, Math.floor(amount / setPrice));
      return { wins: true, payout: prize * numSets };
    } else {
      return { wins: true, payout: amount * payoutRate };
    }
  }
  return { wins: false, payout: 0 };
}

// Helper: Verify LINE Signature
async function verifySignature(body: string, signature: string, channelSecret: string): Promise<boolean> {
  if (!signature || !channelSecret) return false;
  
  // Diagnostic log
  console.log(`Verifying signature. Secret length: ${channelSecret.length}. Mask: ${channelSecret.substring(0, 4)}...${channelSecret.substring(Math.max(0, channelSecret.length - 4))}`);
  
  const encoder = new TextEncoder();
  const secretKeyData = encoder.encode(channelSecret);
  const key = await crypto.subtle.importKey(
    "raw",
    secretKeyData,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const bodyData = encoder.encode(body);
  const signatureBuffer = await crypto.subtle.sign(
    "HMAC",
    key,
    bodyData
  );
  
  const calculatedSignature = encodeBase64(new Uint8Array(signatureBuffer));
  const isValid = calculatedSignature === signature;
  
  if (!isValid) {
    console.warn(`Signature mismatch. LINE sent: "${signature.substring(0, 8)}...", Computed: "${calculatedSignature.substring(0, 8)}..."`);
  }
  return isValid;
}

// Helper to split text by character limit without cutting lines
function splitTextByLimit(textStr: string, limit = 4000): string[] {
  if (!textStr) return [];
  if (textStr.length <= limit) return [textStr];
  const lines = textStr.split('\n');
  const chunks: string[] = [];
  let currentChunk = '';
  for (const line of lines) {
    if ((currentChunk + '\n' + line).length > limit) {
      if (currentChunk) chunks.push(currentChunk);
      currentChunk = line;
    } else {
      currentChunk = currentChunk === '' ? line : currentChunk + '\n' + line;
    }
  }
  if (currentChunk) chunks.push(currentChunk);
  return chunks;
}

// Helper: Send Reply Message to LINE
async function sendLineReply(
  replyToken: string,
  textOrPayload: string | Record<string, any> | Array<string | Record<string, any>>,
  pushDestination?: string
): Promise<void> {
  if (!LINE_CHANNEL_ACCESS_TOKEN) {
    console.error("LINE_CHANNEL_ACCESS_TOKEN not configured");
    return;
  }

  let messages: Array<any> = [];
  if (Array.isArray(textOrPayload)) {
    messages = textOrPayload.map(item => {
      if (typeof item === "string") {
        return { type: "text", text: item };
      }
      return item;
    });
  } else {
    const message = typeof textOrPayload === "string"
      ? {
          type: "text",
          text: textOrPayload
        }
      : textOrPayload;
    messages = [message];
  }

  if (messages.length > 5) {
    messages = messages.slice(0, 5);
  }

  const response = await fetch("https://api.line.me/v2/bot/message/reply", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${LINE_CHANNEL_ACCESS_TOKEN}`
    },
    body: JSON.stringify({
      replyToken,
      messages
    })
  });
  if (!response.ok) {
    const errText = await response.text();
    console.error(`[LINE REPLY FAILED] Status ${response.status}: ${errText}`);

    // If reply failed and pushDestination is available, fall back to pushMessage!
    if (pushDestination) {
      console.warn(`[LINE REPLY FALLBACK] Attempting push fallback to destination: ${pushDestination}`);
      try {
        await sendLinePush(pushDestination, textOrPayload);
        return;
      } catch (pushFallbackErr) {
        console.error("sendLineReply push fallback failed:", pushFallbackErr);
      }
    }
  } else {
    console.log(`[LINE REPLY SUCCESS] Sent reply successfully via replyToken`);
  }
}

// Helper: Send LINE Push Message (proactive, no reply token needed)
async function sendLinePush(
  to: string,
  textOrPayload: string | Record<string, any> | Array<string | Record<string, any>>,
  dealerId?: string
): Promise<void> {
  if (!LINE_CHANNEL_ACCESS_TOKEN) {
    console.error("LINE_CHANNEL_ACCESS_TOKEN not configured");
    return;
  }

  let messages: Array<any> = [];
  if (Array.isArray(textOrPayload)) {
    messages = textOrPayload.map(item => {
      if (typeof item === "string") {
        return { type: "text", text: item };
      }
      return item;
    });
  } else {
    const message = typeof textOrPayload === "string"
      ? { type: "text", text: textOrPayload }
      : textOrPayload;
    messages = [message];
  }

  if (messages.length > 5) {
    messages = messages.slice(0, 5);
  }

  try {
    const response = await fetch("https://api.line.me/v2/bot/message/push", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${LINE_CHANNEL_ACCESS_TOKEN}`
      },
      body: JSON.stringify({
        to,
        messages
      })
    });

    if (!response.ok) {
      const errText = await response.text();
      console.error(`Failed to send LINE push: ${response.status} - ${errText}`);
    }
  } catch (pushErr: any) {
    console.error(`Error sending LINE push:`, pushErr);
  }
}

// Helper: Handle onboarding button choice / switch / cancel
async function handleOnboardingAction(params: {
  action: OnboardingAction;
  stateRow: OnboardingStateRecord;
  actorUid: string;
  replyToken: string;
  disableAutoRegister: boolean;
}) {
  const { action, stateRow, actorUid, replyToken, disableAutoRegister } = params;

  if (action === 'cancel') {
    await supabase
      .from('line_group_onboarding_states')
      .update({
        status: 'cancelled',
        updated_at: new Date().toISOString(),
      })
      .eq('id', stateRow.id);

    await sendLineReply(
      replyToken,
      `🚫 ยกเลิกขั้นตอนการลงทะเบียนสำหรับคุณ ${stateRow.display_name} เรียบร้อยค่ะ`
    );
    return;
  }

  if (action === 'new_account' && disableAutoRegister) {
    await sendLineReply(
      replyToken,
      buildAwaitingPrimaryRefMessage({
        displayName: stateRow.display_name,
        targetUid: stateRow.target_line_user_id,
        disableAutoRegister: true,
      })
    );
    return;
  }

  const nextStep = action === 'new_account' ? 'awaiting_email' : 'awaiting_primary_ref';
  const nextExpiry = new Date(Date.now() + 30 * 60 * 1000).toISOString();

  await supabase
    .from('line_group_onboarding_states')
    .update({
      step: nextStep,
      disable_auto_register: disableAutoRegister,
      initiated_by_line_user_id: actorUid,
      expires_at: nextExpiry,
      updated_at: new Date().toISOString(),
    })
    .eq('id', stateRow.id);

  if (nextStep === 'awaiting_email') {
    await sendLineReply(
      replyToken,
      buildAwaitingEmailMessage({
        displayName: stateRow.display_name,
        targetUid: stateRow.target_line_user_id,
        disableAutoRegister,
      })
    );
  } else {
    await sendLineReply(
      replyToken,
      buildAwaitingPrimaryRefMessage({
        displayName: stateRow.display_name,
        targetUid: stateRow.target_line_user_id,
        disableAutoRegister,
      })
    );
  }
}

// Helper: Atomically assign a profile as primary owner when a single_primary group has none yet
async function tryBindPrimaryProfileIfUnset(groupId: string, profileId: string): Promise<boolean> {
  const { data: groupMeta } = await supabase
    .from('line_groups')
    .select('id, group_binding_mode, primary_profile_id')
    .eq('line_group_id', groupId)
    .eq('is_active', true)
    .maybeSingle();

  if (groupMeta && groupMeta.group_binding_mode === 'single_primary' && !groupMeta.primary_profile_id) {
    const { data: updatedPrimaryGroup } = await supabase
      .from('line_groups')
      .update({
        primary_profile_id: profileId,
        updated_at: new Date().toISOString(),
      })
      .eq('id', groupMeta.id)
      .is('primary_profile_id', null)
      .select('id')
      .maybeSingle();
    return Boolean(updatedPrimaryGroup);
  }
  return false;
}

// Helper: Complete onboarding when awaiting real email or primary account reference
async function processOnboardingTextResponse(params: {
  stateRow: OnboardingStateRecord;
  text: string;
  replyToken: string;
  groupId: string;
  sourceType: string;
  disableAutoRegister: boolean;
}) {
  const { stateRow, text, replyToken, groupId, sourceType, disableAutoRegister } = params;
  const targetUid = stateRow.target_line_user_id;
  const displayName = stateRow.display_name || 'สมาชิกใหม่';

  if (stateRow.step === 'awaiting_email') {
    if (disableAutoRegister) {
      await sendLineReply(
        replyToken,
        `🔒 กลุ่มนี้ปิดการสมัครสมาชิกอัตโนมัติ กรุณาเลือกเป็นผู้ช่วยคีย์ข้อมูลค่ะ`,
        groupId
      );
      return;
    }

    if (!isValidEmailAddress(text)) {
      const prompt = buildAwaitingEmailMessage({
        displayName,
        targetUid,
        disableAutoRegister,
      });
      await sendLineReply(replyToken, {
        ...prompt,
        text:
          `❌ รูปแบบอีเมลไม่ถูกต้องค่ะ\n` +
          `กรุณาพิมพ์อีเมลจริงของคุณ ${displayName} อีกครั้ง (เช่น sommai@gmail.com)`,
      }, groupId);
      return;
    }

    const realEmail = text.trim().toLowerCase();

    // Reject duplicate email to prevent claiming an existing user account from group chat
    const { data: emailOwner } = await supabase
      .from('profiles')
      .select('id')
      .ilike('email', realEmail)
      .maybeSingle();

    if (emailOwner) {
      const prompt = buildAwaitingEmailMessage({
        displayName,
        targetUid,
        disableAutoRegister,
      });
      await sendLineReply(replyToken, {
        ...prompt,
        text:
          `❌ อีเมล "${realEmail}" ถูกใช้งานในระบบแล้วค่ะ\n` +
          `กรุณาพิมพ์อีเมลอื่น หรือเข้าสู่ระบบเว็บแอปเพื่อนำ LINE User ID ไปผูกในหน้าโปรไฟล์ค่ะ`,
      }, groupId);
      return;
    }

    // Double-check UID has not already been bound in the meantime
    const { data: existingUidProfile } = await supabase
      .from('profiles')
      .select('id, full_name, member_code')
      .eq('line_user_id', targetUid)
      .maybeSingle();

    if (existingUidProfile) {
      const { data: mem } = await supabase
        .from('user_dealer_memberships')
        .select('id')
        .eq('user_id', existingUidProfile.id)
        .eq('dealer_id', stateRow.dealer_id)
        .maybeSingle();

      if (!mem) {
        await supabase.from('user_dealer_memberships').insert({
          user_id: existingUidProfile.id,
          dealer_id: stateRow.dealer_id,
          status: 'active',
        });
      }

      await supabase
        .from('line_group_onboarding_states')
        .update({ status: 'completed', updated_at: new Date().toISOString() })
        .eq('id', stateRow.id);

      const boundExistingAsPrimary = await tryBindPrimaryProfileIfUnset(groupId, existingUidProfile.id);

      await sendLineReply(
        replyToken,
        boundExistingAsPrimary
          ? `✅ ตั้งคุณ ${existingUidProfile.full_name || displayName} (${existingUidProfile.member_code || '-'}) เป็นบัญชีหลักของกลุ่มนี้เรียบร้อยแล้วค่ะ! 🎉\nสามารถพิมพ์ส่งโพยได้ทันทีค่ะ`
          : buildExistingMemberWelcomeMessage({
              fullName: existingUidProfile.full_name,
              memberCode: existingUidProfile.member_code,
              targetUid,
            }),
        groupId
      );
      return;
    }

    const generatedPassword = generateReadablePassword(8);
    const { data: authUser, error: authErr } = await supabase.auth.admin.createUser({
      email: realEmail,
      password: generatedPassword,
      email_confirm: true,
      user_metadata: { full_name: displayName },
    });

    if (authErr || !authUser?.user?.id) {
      console.error(`Error creating real-email auth user for LINE member ${targetUid}:`, authErr);
      const prompt = buildAwaitingEmailMessage({
        displayName,
        targetUid,
        disableAutoRegister,
      });
      const duplicateAuthMsg = authErr?.message?.toLowerCase().includes('already')
        ? `❌ อีเมล "${realEmail}" มีบัญชีอยู่ในระบบแล้วค่ะ กรุณาพิมพ์อีเมลอื่นอีกครั้ง`
        : `❌ ไม่สามารถใช้อีเมล "${realEmail}" ได้ (${authErr?.message || 'เกิดข้อผิดพลาด'}) กรุณาพิมพ์อีเมลอื่นอีกครั้ง`;
      await sendLineReply(replyToken, { ...prompt, text: duplicateAuthMsg }, groupId);
      return;
    }

    const newUserId = authUser.user.id;
    const { data: updatedProfile } = await supabase
      .from('profiles')
      .update({
        line_user_id: targetUid,
        full_name: displayName,
        email: realEmail,
        updated_at: new Date().toISOString(),
      })
      .eq('id', newUserId)
      .select('id, full_name, email, member_code')
      .maybeSingle();

    const { data: existingMem } = await supabase
      .from('user_dealer_memberships')
      .select('id')
      .eq('user_id', newUserId)
      .eq('dealer_id', stateRow.dealer_id)
      .maybeSingle();

    if (!existingMem) {
      await supabase.from('user_dealer_memberships').insert({
        user_id: newUserId,
        dealer_id: stateRow.dealer_id,
        status: 'active',
      });
    }

    await supabase
      .from('line_group_onboarding_states')
      .update({ status: 'completed', updated_at: new Date().toISOString() })
      .eq('id', stateRow.id);

    upsertGroupMember(groupId, targetUid, sourceType, displayName, newUserId).catch(err => {
      console.error(`Error updating line_group_members after onboarding ${targetUid}:`, err);
    });

    // If group is in single_primary mode without a primary yet, auto-bind this new account atomically
    const boundAsGroupPrimary = await tryBindPrimaryProfileIfUnset(groupId, newUserId);

    await sendLineReply(
      replyToken,
      boundAsGroupPrimary
        ? buildSinglePrimaryPrimaryCreatedMessage({
            displayName: updatedProfile?.full_name || displayName,
            targetUid,
            memberCode: updatedProfile?.member_code,
            email: realEmail,
            password: generatedPassword,
          })
        : buildNewAccountWelcomeMessage({
            displayName: updatedProfile?.full_name || displayName,
            targetUid,
            memberCode: updatedProfile?.member_code,
            email: realEmail,
            password: generatedPassword,
          }),
      groupId
    );
    return;
  }

  if (stateRow.step === 'awaiting_primary_ref') {
    const ref = extractMemberRefCandidate(text);
    if (!ref) {
      const prompt = buildAwaitingPrimaryRefMessage({
        displayName,
        targetUid,
        disableAutoRegister,
      });
      await sendLineReply(replyToken, {
        ...prompt,
        text:
          `❌ รูปแบบรหัสไม่ถูกต้องค่ะ\n` +
          `กรุณาพิมพ์ รหัสสมาชิก 5 ตัว (เช่น 10050) หรือ LINE UID (ขึ้นต้นด้วย U...) ของบัญชีหลักค่ะ`,
      }, groupId);
      return;
    }

    let primaryQuery = supabase
      .from('profiles')
      .select('id, full_name, member_code, line_user_id');

    if (ref.kind === 'uid') {
      primaryQuery = primaryQuery.eq('line_user_id', ref.value);
    } else {
      primaryQuery = primaryQuery.eq('member_code', ref.value);
    }

    const { data: primaryProfile } = await primaryQuery.maybeSingle();
    if (!primaryProfile) {
      const prompt = buildAwaitingPrimaryRefMessage({
        displayName,
        targetUid,
        disableAutoRegister,
      });
      await sendLineReply(replyToken, {
        ...prompt,
        text:
          `❌ ไม่พบบัญชีหลัก "${ref.value}" ในระบบค่ะ\n` +
          `กรุณาตรวจสอบ รหัสสมาชิก 5 ตัว หรือ LINE UID แล้วพิมพ์ใหม่อีกครั้งค่ะ`,
      }, groupId);
      return;
    }

    if (primaryProfile.id !== stateRow.dealer_id) {
      const { data: primaryMem } = await supabase
        .from('user_dealer_memberships')
        .select('status')
        .eq('user_id', primaryProfile.id)
        .eq('dealer_id', stateRow.dealer_id)
        .eq('status', 'active')
        .maybeSingle();

      if (!primaryMem) {
        const prompt = buildAwaitingPrimaryRefMessage({
          displayName,
          targetUid,
          disableAutoRegister,
        });
        await sendLineReply(replyToken, {
          ...prompt,
          text:
            `❌ บัญชีคุณ ${primaryProfile.full_name || ref.value} ยังไม่ได้เป็นสมาชิกที่ใช้งานอยู่ของห้องเจ้ามือนี้ค่ะ\n` +
            `กรุณาระบุรหัสสมาชิกหรือ LINE UID อื่นค่ะ`,
        }, groupId);
        return;
      }
    }

    const { data: bindRes, error: bindErr } = await supabase.rpc('bind_member_line_assistant', {
      p_dealer_id: stateRow.dealer_id,
      p_profile_id: primaryProfile.id,
      p_line_user_id: targetUid,
      p_assistant_name: displayName,
    });

    if (bindErr || !bindRes?.success) {
      const prompt = buildAwaitingPrimaryRefMessage({
        displayName,
        targetUid,
        disableAutoRegister,
      });
      await sendLineReply(replyToken, {
        ...prompt,
        text: `❌ ไม่สามารถผูกผู้ช่วยคีย์ได้: ${bindRes?.message || bindErr?.message || 'เกิดข้อผิดพลาด'}`,
      }, groupId);
      return;
    }

    await supabase
      .from('line_group_onboarding_states')
      .update({ status: 'completed', updated_at: new Date().toISOString() })
      .eq('id', stateRow.id);

    upsertGroupMember(groupId, targetUid, sourceType, displayName, primaryProfile.id).catch(err => {
      console.error(`Error updating line_group_members for assistant ${targetUid}:`, err);
    });

    await sendLineReply(
      replyToken,
      buildAssistantWelcomeMessage({
        assistantName: displayName,
        targetUid,
        primaryName: bindRes.primary_name || primaryProfile.full_name || 'บัญชีหลัก',
        primaryCode: bindRes.primary_code || primaryProfile.member_code,
      }),
      groupId
    );
  }
}

// Helper: Resolve target LINE group ID (line_group_id string or database UUID) to line_group_id
async function resolveTargetLineGroupId(groupIdOrId: string | null | undefined): Promise<string | null> {
  if (!groupIdOrId) return null;
  const strId = String(groupIdOrId).trim();
  if (!strId) return null;

  try {
    const { data: matchedGroup } = await supabase
      .from('line_groups')
      .select('line_group_id')
      .or(`id.eq.${strId},line_group_id.eq.${strId}`)
      .eq('is_active', true)
      .limit(1)
      .maybeSingle();

    if (matchedGroup?.line_group_id) {
      return matchedGroup.line_group_id;
    }
  } catch (err) {
    console.error("Error resolving target LINE group ID:", err);
  }

  if (strId.startsWith('C') || strId.startsWith('c')) {
    return strId;
  }

  return null;
}

// Helper: Fetch Group Name from LINE API
async function fetchGroupName(groupId: string): Promise<string | null> {
  if (!LINE_CHANNEL_ACCESS_TOKEN || !groupId) return null;
  if (!groupId.startsWith('C')) {
    // Only group chats (starting with C) support the summary endpoint
    return null;
  }
  try {
    const response = await fetch(`https://api.line.me/v2/bot/group/${groupId}/summary`, {
      method: "GET",
      headers: {
        "Authorization": `Bearer ${LINE_CHANNEL_ACCESS_TOKEN}`
      }
    });
    if (response.ok) {
      const data = await response.json();
      return data.groupName || null;
    } else {
      const errText = await response.text();
      console.warn(`Failed to fetch group summary for ${groupId}: ${response.status} - ${errText}`);
    }
  } catch (error) {
    console.error(`Error fetching group summary for ${groupId}:`, error);
  }
  return null;
}

// Helper: Fetch User Profile from LINE API
async function fetchLineUserProfile(groupId: string, userId: string, sourceType: string): Promise<{ displayName: string } | null> {
  if (!LINE_CHANNEL_ACCESS_TOKEN || !userId) return null;
  
  let url = `https://api.line.me/v2/bot/profile/${userId}`;
  if (sourceType === 'group' && groupId) {
    url = `https://api.line.me/v2/bot/group/${groupId}/member/${userId}`;
  } else if (sourceType === 'room' && groupId) {
    url = `https://api.line.me/v2/bot/room/${groupId}/member/${userId}`;
  }
  
  try {
    const response = await fetch(url, {
      method: "GET",
      headers: {
        "Authorization": `Bearer ${LINE_CHANNEL_ACCESS_TOKEN}`
      }
    });
    if (response.ok) {
      const data = await response.json();
      return {
        displayName: data.displayName || 'Unknown LINE User'
      };
    } else {
      const errText = await response.text();
      console.warn(`Failed to fetch user profile for ${userId} in ${groupId}: ${response.status} - ${errText}`);
      
      // Fallback to general profile
      if (sourceType === 'group' || sourceType === 'room') {
        const fallbackResponse = await fetch(`https://api.line.me/v2/bot/profile/${userId}`, {
          method: "GET",
          headers: {
            "Authorization": `Bearer ${LINE_CHANNEL_ACCESS_TOKEN}`
          }
        });
        if (fallbackResponse.ok) {
          const data = await fallbackResponse.json();
          return {
            displayName: data.displayName || 'Unknown LINE User'
          };
        }
      }
    }
  } catch (error) {
    console.error(`Error fetching user profile for ${userId}:`, error);
  }
  return null;
}

// Helper: Upsert LINE Group Member details
async function upsertGroupMember(groupId: string, userId: string, sourceType: string, preFetchedDisplayName?: string, preFetchedUserId?: string | null) {
  if (!groupId || !userId) return;
  if (!groupId.startsWith('C') && !groupId.startsWith('R')) return; // Only for groups/rooms

  try {
    // 1. Check if group exists in line_groups
    const { data: group } = await supabase
      .from('line_groups')
      .select('id')
      .eq('line_group_id', groupId)
      .eq('is_active', true)
      .maybeSingle();

    if (!group) return;

    // 2. Check if member already exists in line_group_members
    const { data: existingMember } = await supabase
      .from('line_group_members')
      .select('id, display_name, user_id')
      .eq('line_group_id', groupId)
      .eq('line_user_id', userId)
      .maybeSingle();

    // 3. Find if there is a profile linked to this line_user_id (if not pre-fetched)
    let linkedUserId = preFetchedUserId;
    if (linkedUserId === undefined) {
      const { data: profile } = await supabase
        .from('profiles')
        .select('id')
        .eq('line_user_id', userId)
        .maybeSingle();
      linkedUserId = profile ? profile.id : null;
    }

    if (existingMember) {
      // If linked user_id changed, update it
      if (existingMember.user_id !== linkedUserId) {
        await supabase
          .from('line_group_members')
          .update({
            user_id: linkedUserId,
            updated_at: new Date().toISOString()
          })
          .eq('id', existingMember.id);
      }
      return;
    }

    // 4. Resolve display name
    let displayName = preFetchedDisplayName;
    if (!displayName) {
      const lineProfile = await fetchLineUserProfile(groupId, userId, sourceType);
      displayName = lineProfile?.displayName || 'คุณสมาชิกใหม่';
    }

    // 5. Insert new member
    await supabase
      .from('line_group_members')
      .insert({
        line_group_id: groupId,
        line_user_id: userId,
        display_name: displayName,
        user_id: linkedUserId
      });

  } catch (error) {
    console.error(`Error in upsertGroupMember for user ${userId} in group ${groupId}:`, error);
  }
}

interface ExcessItem {
  bet_type: string;
  numbers: string;
  amount: number;
  notes?: string;
  isConvertedFromTod?: boolean;
  isMergedWithTod?: boolean;
  originalTodNumbers?: string;
  originalTodAmount?: number;
  convertedTodAmount?: number;
  originalTopAmount?: number;
}

// Helper: Calculate excess volume for a round
async function calculateRoundExcess(roundId: string): Promise<ExcessItem[]> {
  // Fetch active round to get set_prices and lottery_type
  const { data: roundData } = await supabase
    .from('lottery_rounds')
    .select('set_prices, lottery_type')
    .eq('id', roundId)
    .maybeSingle();

  const setPrices = roundData?.set_prices || {};
  const setPrice = Number(setPrices['4_top'] || 120);
  const lotteryType = roundData?.lottery_type || '';
  const isSetBasedLottery = ['lao', 'hanoi'].includes(lotteryType);

  let submissions: any[] = [];
  let subErr = null;
  try {
    const { data: subsData, error: err } = await fetchAllRows((from, to) =>
      supabase
        .from('submissions')
        .select('bet_type, numbers, amount, created_at')
        .eq('round_id', roundId)
        .eq('is_deleted', false)
        .range(from, to)
    );
    subErr = err;
    submissions = subsData || [];
  } catch (err) {
    subErr = err;
  }

  if (subErr || !submissions) return [];

  const { data: typeLimits, error: tlErr } = await supabase
    .from('type_limits')
    .select('bet_type, max_per_number')
    .eq('round_id', roundId);

  const typeLimitsMap: Record<string, number> = {};
  (typeLimits || []).forEach((tl: any) => {
    typeLimitsMap[tl.bet_type] = Number(tl.max_per_number);
  });

  const { data: numberLimits, error: nlErr } = await supabase
    .from('number_limits')
    .select('bet_type, numbers, max_amount, include_reversed, reversed_numbers, limit_type, payout_percent, time_condition')
    .eq('round_id', roundId);

  const numberLimitsMap: Record<string, number> = {};
  (numberLimits || []).forEach((nl: any) => {
    const key = `${nl.bet_type}|${nl.numbers}`;
    numberLimitsMap[key] = Number(nl.max_amount);
  });

  const { data: transfers, error: trErr } = await supabase
    .from('bet_transfers')
    .select('bet_type, numbers, amount, status')
    .eq('round_id', roundId);

  const transfersList = (transfers || []).filter((t: any) => t.status !== 'returned');

  const excessItems: ExcessItem[] = [];

  // Group submissions
  const grouped: Record<string, {
    bet_type: string;
    numbers: string;
    totalAmt: number;
    setCount: number;
    submissions: any[];
  }> = {};

  submissions.forEach((sub: any) => {
    const subNum = normalizeNumber(sub.numbers, sub.bet_type);
    const lookupBetType = getLimitLookupBetType(sub.bet_type);
    const key = `${lookupBetType}|${subNum}`;
    if (!grouped[key]) {
      grouped[key] = {
        bet_type: lookupBetType,
        numbers: subNum,
        totalAmt: 0,
        setCount: 0,
        submissions: []
      };
    }
    grouped[key].totalAmt += Number(sub.amount || 0);
    grouped[key].submissions.push(sub);
    if (isSetBasedLottery && (sub.bet_type === '4_set' || sub.bet_type === '4_top')) {
      grouped[key].setCount += Math.ceil(Number(sub.amount || 0) / setPrice);
    }
  });

  // Calculate set-based excess if Lao/Hanoi lottery
  if (isSetBasedLottery) {
    const defaultSetLimits = DEFAULT_TYPE_LIMITS[lotteryType] || {};
    const limit3Set = typeLimitsMap['3_set'] !== undefined ? typeLimitsMap['3_set'] : (defaultSetLimits['3_set'] !== undefined ? defaultSetLimits['3_set'] : 999999999);
    const merged4Set = typeLimitsMap['4_set'] !== undefined ? typeLimitsMap['4_set'] : defaultSetLimits['4_set'];
    const merged4Top = typeLimitsMap['4_top'] !== undefined ? typeLimitsMap['4_top'] : defaultSetLimits['4_top'];
    const limit4Set = merged4Set !== undefined ? merged4Set : (merged4Top !== undefined ? merged4Top : 999999999);

    // Group 4-digit submissions by their last 3 digits
    const groupedByLast3: Record<string, {
      last3Digits: string;
      exactMatches: Record<string, {
        numbers: string;
        setCount: number;
        submissions: any[];
      }>;
      totalSets: number;
      submissions: any[];
    }> = {};

    Object.values(grouped).forEach(group => {
      if ((group.bet_type === '4_set' || group.bet_type === '4_top') && group.numbers?.length === 4) {
        const last3 = group.numbers.slice(-3);
        if (!groupedByLast3[last3]) {
          groupedByLast3[last3] = {
            last3Digits: last3,
            exactMatches: {},
            totalSets: 0,
            submissions: []
          };
        }

        if (!groupedByLast3[last3].exactMatches[group.numbers]) {
          groupedByLast3[last3].exactMatches[group.numbers] = {
            numbers: group.numbers,
            setCount: 0,
            submissions: []
          };
        }
        groupedByLast3[last3].exactMatches[group.numbers].setCount += group.setCount;
        groupedByLast3[last3].exactMatches[group.numbers].submissions.push(...group.submissions);
        groupedByLast3[last3].totalSets += group.setCount;
        groupedByLast3[last3].submissions.push(...group.submissions);
      }
    });

    const exactExcessSetsMap: Record<string, number> = {};

    // Process each last-3-digit group
    Object.values(groupedByLast3).forEach(group3 => {
      const exactMatchGroups = Object.values(group3.exactMatches);

      // Sort by earliest submission (FIFO)
      exactMatchGroups.sort((a, b) => {
        const aTime = Math.min(...a.submissions.map(s => new Date(s.created_at).getTime()));
        const bTime = Math.min(...b.submissions.map(s => new Date(s.created_at).getTime()));
        return aTime - bTime;
      });

      // 1. Process 4_set exact limit excess first
      exactMatchGroups.forEach(exactGroup => {
        exactGroup.submissions.sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());

        const exactTransferred = transfersList
          .filter(t => (t.bet_type === '4_set' || t.bet_type === '4_top') && t.numbers === exactGroup.numbers)
          .reduce((sum, t) => sum + Math.floor((Number(t.amount) || 0) / setPrice), 0);

        const effectiveLimit = limit4Set + exactTransferred;

        if (exactGroup.setCount > effectiveLimit) {
          const excess4 = exactGroup.setCount - effectiveLimit;
          exactExcessSetsMap[exactGroup.numbers] = excess4;
        }
      });

      // 2. Process 3_digit_match limit excess (FIFO across same last 3 digits)
      const uniqueNumbers = Object.keys(group3.exactMatches);
      const sortedNumbers = uniqueNumbers.sort((a, b) => {
        const aTime = Math.min(...group3.exactMatches[a].submissions.map(s => new Date(s.created_at).getTime()));
        const bTime = Math.min(...group3.exactMatches[b].submissions.map(s => new Date(s.created_at).getTime()));
        return aTime - bTime;
      });

      const totalTransferred3Set = transfersList
        .filter(t => (t.bet_type === '4_set' || t.bet_type === '3_set') && t.numbers?.slice(-3) === group3.last3Digits)
        .reduce((sum, t) => sum + Math.floor((Number(t.amount) || 0) / setPrice), 0);

      let remaining3SetLimit = limit3Set + totalTransferred3Set;

      sortedNumbers.forEach((num) => {
        const exactGroup = group3.exactMatches[num];
        const setsToKeep = Math.min(exactGroup.setCount, remaining3SetLimit);
        remaining3SetLimit -= setsToKeep;

        const excessSets3 = exactGroup.setCount - setsToKeep;
        if (excessSets3 > 0) {
          const prevExcess = exactExcessSetsMap[num] || 0;
          exactExcessSetsMap[num] = Math.max(prevExcess, excessSets3);
        }
      });

      // Push final excess items for this group
      sortedNumbers.forEach((num) => {
        const excessSets = exactExcessSetsMap[num] || 0;
        if (excessSets > 0) {
          excessItems.push({
            bet_type: '4_set',
            numbers: num,
            amount: excessSets * setPrice
          });
        }
      });
    });
  }

  // Process other bet types normally
  for (const group of Object.values(grouped)) {
    if (isSetBasedLottery && (group.bet_type === '4_set' || group.bet_type === '4_top')) {
      continue;
    }

    const limitLookupBetType = getLimitLookupBetType(group.bet_type);

    // Find number limit: direct match → reversed match → normalized match (mirrors web app findMatchingLimit)
    let numberLimit = (numberLimits || []).find((nl: any) => {
      const nlBetType = getLimitLookupBetType(nl.bet_type);
      return nlBetType === limitLookupBetType && nl.numbers === group.numbers;
    });
    if (!numberLimit) {
      numberLimit = (numberLimits || []).find((nl: any) => {
        const nlBetType = getLimitLookupBetType(nl.bet_type);
        return nl.include_reversed && nlBetType === limitLookupBetType && Array.isArray(nl.reversed_numbers) && nl.reversed_numbers.includes(group.numbers);
      });
    }
    if (!numberLimit && PERMUTATION_BET_TYPES.includes(limitLookupBetType)) {
      const normalizedNumbers = normalizeNumber(group.numbers, limitLookupBetType);
      numberLimit = (numberLimits || []).find((nl: any) => {
        const nlBetType = getLimitLookupBetType(nl.bet_type);
        return nlBetType === limitLookupBetType && normalizeNumber(nl.numbers, nl.bet_type) === normalizedNumbers;
      });
    }

    const isRateDef = isRateLimitDefault(numberLimit);
    const numLimit = (numberLimit !== undefined && !isRateDef) ? Number(numberLimit.max_amount) : undefined;
    const defaultTypeLimit = (DEFAULT_TYPE_LIMITS[lotteryType] || {})[limitLookupBetType];
    const typeLimit = typeLimitsMap[limitLookupBetType] !== undefined ? typeLimitsMap[limitLookupBetType] : defaultTypeLimit;
    const limit = numLimit !== undefined ? numLimit : (typeLimit !== undefined ? typeLimit : 999999999);

    const alreadyTransferred = transfersList
      .filter(t => {
        let tNum = t.numbers;
        if (t.bet_type === '3_tod' || t.bet_type === '4_tod') {
          tNum = tNum.split('').sort().join('');
        }
        const tBetType = getLimitLookupBetType(t.bet_type);
        return tBetType === limitLookupBetType && tNum === group.numbers;
      })
      .reduce((sum, t) => sum + Number(t.amount || 0), 0);

    const currentExcess = group.totalAmt - limit - alreadyTransferred;

    if (currentExcess > 0) {
      excessItems.push({
        bet_type: group.bet_type,
        numbers: group.numbers,
        amount: currentExcess
      });
    }
  }

  return excessItems;
}

async function performLayoff(
  dealerId: string,
  roundId: string,
  lotteryType: string,
  items: ExcessItem[]
): Promise<{ success: boolean; message: string; text?: string; targetDealerName?: string }> {
  if (items.length === 0) {
    return { success: true, message: 'ไม่มีรายการให้ตีออก' };
  }

  // Try to get the default upstream dealer first, fallback to first active one
  let connection: any = null;
  const { data: defaultConn, error: defaultErr } = await supabase
    .from('dealer_upstream_connections')
    .select('*')
    .eq('dealer_id', dealerId)
    .eq('status', 'active')
    .eq('is_blocked', false)
    .eq('is_default', true)
    .limit(1)
    .maybeSingle();

  if (!defaultErr && defaultConn) {
    connection = defaultConn;
  } else {
    // Fallback: pick first active non-blocked connection
    const { data: fallbackConn, error: fallbackErr } = await supabase
      .from('dealer_upstream_connections')
      .select('*')
      .eq('dealer_id', dealerId)
      .eq('status', 'active')
      .eq('is_blocked', false)
      .limit(1)
      .maybeSingle();
    connection = fallbackConn;
  }

  if (!connection) {
    return { success: false, message: 'กรุณาตั้งค่าเจ้ามือปลายทาง (Upstream Connection) บนหน้าเว็บก่อน\nไปที่ แดชบอร์ดเจ้ามือ → แท็บ "เจ้ามือตีออก" → กดปุ่ม "ตั้งเป็นเจ้ามือหลัก"' };
  }

  const upstreamDealerId = connection.upstream_dealer_id;
  const targetDealerName = connection.upstream_name || 'Upstream Dealer';
  
  let targetRoundId: string | null = null;
  if (connection.is_linked && upstreamDealerId) {
    const { data: upRound } = await supabase
      .from('lottery_rounds')
      .select('id')
      .eq('dealer_id', upstreamDealerId)
      .eq('lottery_type', lotteryType)
      .eq('status', 'open')
      .is('dealer_deleted_at', null)
        .is('audit_locked_at', null)
      .limit(1)
      .maybeSingle();

    if (upRound) {
      targetRoundId = upRound.id;
    }
  }

  const batchId = crypto.randomUUID();
  const timestamp = new Date().toISOString();
  const transferInserts: any[] = [];

  // Group items by category for copy-pasting
  const topBets: string[] = [];
  const bottomBets: string[] = [];
  const todBets: string[] = [];
  const runTopBets: string[] = [];
  const runBottomBets: string[] = [];
  const setBets: string[] = [];
  const otherBets: string[] = [];

  for (const item of items) {
    let targetSubmissionId: string | null = null;

    if (targetRoundId && upstreamDealerId) {
      const { data: upSub, error: upSubErr } = await supabase
        .from('submissions')
        .insert({
          round_id: targetRoundId,
          user_id: dealerId,
          bet_type: item.bet_type,
          numbers: item.numbers,
          amount: item.amount,
          source: 'transfer',
          submitted_by: dealerId,
          submitted_by_type: 'dealer',
          created_at: timestamp,
          updated_at: timestamp
        })
        .select('id')
        .single();

      if (!upSubErr && upSub) {
        targetSubmissionId = upSub.id;
      }
    }

    transferInserts.push({
      round_id: roundId,
      bet_type: item.bet_type,
      numbers: item.numbers,
      amount: item.amount,
      target_dealer_name: targetDealerName,
      transfer_batch_id: batchId,
      notes: item.notes || null,
      upstream_dealer_id: upstreamDealerId || null,
      is_linked: !!targetRoundId,
      target_round_id: targetRoundId,
      target_submission_id: targetSubmissionId,
      created_at: timestamp,
      updated_at: timestamp
    });

    if (item.bet_type === '3_top' || item.bet_type === '2_top') {
      topBets.push(`${item.numbers}=${item.amount}`);
    } else if (item.bet_type === '2_bottom') {
      bottomBets.push(`${item.numbers}=${item.amount}`);
    } else if (item.bet_type === '3_tod') {
      todBets.push(`${item.numbers}=${item.amount}`);
    } else if (item.bet_type === 'run_top') {
      runTopBets.push(`${item.numbers}=${item.amount}`);
    } else if (item.bet_type === 'run_bottom') {
      runBottomBets.push(`${item.numbers}=${item.amount}`);
    } else if (item.bet_type === '4_set') {
      setBets.push(item.numbers);
    } else {
      const betLabel = item.bet_type === '3_top' ? 'บน' : item.bet_type === '2_top' ? 'บน' : item.bet_type === '2_bottom' ? 'ล่าง' : item.bet_type;
      otherBets.push(`${item.numbers}=${item.amount} (${betLabel})`);
    }
  }

  const { error: insertErr } = await supabase
    .from('bet_transfers')
    .insert(transferInserts);

  if (insertErr) {
    console.error("Failed to insert bet transfers:", insertErr);
    return { success: false, message: 'เกิดข้อผิดพลาดทางเทคนิคในการบันทึกการตีออก' };
  }

  if (targetRoundId && upstreamDealerId) {
    updatePendingDeduction(upstreamDealerId).catch(err => {
      console.error("Failed updating upstream pending deduction:", err);
    });
  }

  let copyableBlock = '';
  if (topBets.length > 0) {
    copyableBlock += `บน\n${topBets.join('\n')}\n`;
  }
  if (todBets.length > 0) {
    copyableBlock += `โต๊ด\n${todBets.join('\n')}\n`;
  }
  if (bottomBets.length > 0) {
    copyableBlock += `ล่าง\n${bottomBets.join('\n')}\n`;
  }
  if (runTopBets.length > 0) {
    copyableBlock += `วิ่งบน\n${runTopBets.join('\n')}\n`;
  }
  if (runBottomBets.length > 0) {
    copyableBlock += `วิ่งล่าง\n${runBottomBets.join('\n')}\n`;
  }
  if (setBets.length > 0) {
    copyableBlock += `ชุด\n${setBets.join('\n')}\n`;
  }
  if (otherBets.length > 0) {
    copyableBlock += `${otherBets.join('\n')}\n`;
  }
  copyableBlock = copyableBlock.trim();

  const { data: roundObj } = await supabase
    .from('lottery_rounds')
    .select('lottery_name, round_date, close_time')
    .eq('id', roundId)
    .maybeSingle();

  const lotteryName = roundObj?.lottery_name || lotteryType.toUpperCase();
  const roundDateStr = roundObj ? getRoundDisplayDate(roundObj, false) : '';

  const grandTotal = items.reduce((sum, item) => sum + item.amount, 0);
  let detailText = `✅ ตีเลขออกสำเร็จแล้ว!\n`;
  detailText += `ประเภทหวย: ${lotteryName}\n`;
  detailText += `งวดวันที่: ${roundDateStr}\n`;
  detailText += `ตีออกไปที่: ${targetDealerName}\n`;
  detailText += `💰 ยอดรวมตีออก: ฿${grandTotal.toLocaleString('th-TH')}\n`;
  detailText += `--------------------------\n`;
  detailText += `${copyableBlock}\n`;
  detailText += `--------------------------`;

  return { success: true, message: 'ตีออกสำเร็จ', text: detailText, targetDealerName };
}

// Helper: Return (เอาคืน) a previously transferred batch back from the upstream dealer
async function performReturnBatch(
  batchTransfers: any[]
): Promise<{ success: boolean; message: string }> {
  if (!batchTransfers || batchTransfers.length === 0) {
    return { success: false, message: 'ไม่พบรายการตีออกที่ต้องการเอาคืน' };
  }

  const now = new Date().toISOString();
  const transferIds = batchTransfers.map((t) => t.id);
  const upstreamSubIds = batchTransfers
    .map((t) => t.target_submission_id)
    .filter(Boolean);
  const upstreamDealerIds = [
    ...new Set(batchTransfers.map((t) => t.upstream_dealer_id).filter(Boolean))
  ];

  // 1. Soft-delete the submissions that were created in the upstream dealer's round
  if (upstreamSubIds.length > 0) {
    const { error: subErr } = await supabase
      .from('submissions')
      .update({ is_deleted: true, updated_at: now })
      .in('id', upstreamSubIds);

    if (subErr) {
      console.error('Failed to soft-delete upstream submissions on return:', subErr);
    }
  }

  // 2. Delete the bet_transfers rows entirely (matches the web app's
  //    handleRevertTransfers / handleReclaimReturnedTransfers behaviour for the
  //    SENDER reclaiming their own layoff). Using delete (not status='returned')
  //    avoids the web UI treating it as "returned by upstream" and restores the
  //    excess cleanly.
  const { error: delErr } = await supabase
    .from('bet_transfers')
    .delete()
    .in('id', transferIds);

  if (delErr) {
    console.error('Failed to delete bet transfers on return:', delErr);
    return { success: false, message: 'เกิดข้อผิดพลาดทางเทคนิคในการเอาคืนยอดตีออก' };
  }

  // 3. Refresh the upstream dealer's pending credit deduction in the background
  for (const uid of upstreamDealerIds) {
    updatePendingDeduction(uid).catch((err) => {
      console.error('Failed updating upstream pending deduction on return:', err);
    });
  }

  return { success: true, message: 'เอาคืนสำเร็จ' };
}

// Helper: Check Dealer Credit for Bet (Deno port of creditCheck.js)
async function checkDealerCreditForBet(
  dealerId: string,
  newBetAmount: number,
  preloadedSubscription?: any,
  preloadedCredit?: any
): Promise<{ allowed: boolean; message: string }> {
  try {
    let subscription = preloadedSubscription !== undefined ? preloadedSubscription : null;
    if (preloadedSubscription === undefined) {
      const { data: subscriptions, error: subError } = await supabase
        .from('dealer_subscriptions')
        .select(`
          *,
          subscription_packages (
            id,
            billing_model,
            percentage_rate,
            min_amount_before_charge
          )
        `)
        .eq('dealer_id', dealerId)
        .in('status', ['active', 'trial'])
        .order('created_at', { ascending: false })
        .limit(1);

      subscription = subscriptions?.[0] || null;
      if (subError || !subscription) {
        return { allowed: true, message: 'No active subscription' };
      }
    } else if (!subscription) {
      return { allowed: true, message: 'No active subscription' };
    }

    const pkg = subscription.subscription_packages;
    const billingModel = subscription.billing_model || pkg?.billing_model;

    if (billingModel !== 'percentage' && billingModel !== 'profit_percentage') {
      return { allowed: true, message: 'Not percentage billing' };
    }

    const percentageRate = pkg?.percentage_rate || 0;

    let creditData = preloadedCredit !== undefined ? preloadedCredit : null;
    if (preloadedCredit === undefined) {
      const { data: cd } = await supabase
        .from('dealer_credits')
        .select('balance, pending_deduction')
        .eq('dealer_id', dealerId)
        .single();
      creditData = cd;
    }

    const currentBalance = creditData?.balance || 0;
    const currentPendingDeduction = creditData?.pending_deduction || 0;

    const newPendingFee = newBetAmount * (percentageRate / 100);
    const availableCredit = currentBalance - currentPendingDeduction;
    const hasEnoughCredit = availableCredit >= newPendingFee;

    return {
      allowed: hasEnoughCredit,
      message: hasEnoughCredit
        ? 'เครดิตเพียงพอ'
        : `เครดิตไม่เพียงพอ ต้องการ ฿${newPendingFee.toFixed(2)} แต่มีเครดิตคงเหลือ ฿${availableCredit.toFixed(2)}`
    };
  } catch (error: any) {
    console.error('Error checking dealer credit:', error);
    return { allowed: true, message: 'Error checking credit: ' + error.message };
  }
}

// Helper: Update Pending Deduction in Database (Deno port of creditCheck.js)
async function updatePendingDeduction(dealerId: string): Promise<void> {
  try {
    const { data: subscriptions } = await supabase
      .from('dealer_subscriptions')
      .select(`
        id,
        billing_model,
        subscription_packages (
          id,
          billing_model,
          percentage_rate,
          min_amount_before_charge,
          min_deduction,
          max_deduction
        )
      `)
      .eq('dealer_id', dealerId)
      .in('status', ['active', 'trial'])
      .order('created_at', { ascending: false })
      .limit(1);

    const subscription = subscriptions?.[0] || null;
    const pkg = subscription?.subscription_packages;
    const billingModel = subscription?.billing_model || pkg?.billing_model;

    if (!subscription || (billingModel !== 'percentage' && billingModel !== 'profit_percentage')) {
      return;
    }

    const percentageRate = pkg?.percentage_rate || 0;
    const minAmount = pkg?.min_amount_before_charge || 0;
    const minDeduction = pkg?.min_deduction || 0;
    const maxDeduction = pkg?.max_deduction || 100000;

    const { data: rounds } = await supabase
      .from('lottery_rounds')
      .select('id, lottery_type, lottery_name, is_test_round')
      .eq('dealer_id', dealerId)
      .eq('status', 'open')
      .is('dealer_deleted_at', null)
      .is('audit_locked_at', null)
      .or('is_test_round.is.null,is_test_round.eq.false');

    if (!rounds || rounds.length === 0) {
      await supabase.from('dealer_credits').update({ pending_deduction: 0, updated_at: new Date().toISOString() }).eq('dealer_id', dealerId);
      await supabase.from('round_pending_credits').delete().eq('dealer_id', dealerId);
      return;
    }

    const { data: memberships } = await supabase
      .from('user_dealer_memberships')
      .select('user_id')
      .eq('dealer_id', dealerId)
      .eq('status', 'active');

    const memberUserIds = (memberships || []).map(m => m.user_id);
    const memberIds = new Set(memberUserIds);

    let dealerCreatedUnchangedIds = new Set<string>();
    if (memberUserIds.length > 0) {
      const { data: memberProfiles } = await supabase
        .from('profiles')
        .select('id, password_changed')
        .in('id', memberUserIds);
      
      dealerCreatedUnchangedIds = new Set(
        (memberProfiles || [])
          .filter(p => !p.password_changed)
          .map(p => p.id)
      );
    }

    const { data: downstreamConnections } = await supabase
      .from('dealer_upstream_connections')
      .select('dealer_id, status, is_blocked')
      .eq('upstream_dealer_id', dealerId);
    
    const activeDownstream = (downstreamConnections || []).filter(d => 
      (d.status === 'active' || !d.status) && !d.is_blocked
    );
    const downstreamDealerIds = new Set(activeDownstream.map(d => d.dealer_id));

    let totalPending = 0;

    for (const round of rounds) {
      let allSubs = [];
      try {
        allSubs = await fetchAllSubmissions(round.id);
      } catch (err) {
        console.error("Failed to fetch all submissions in updatePendingDeduction:", err);
      }

      const { data: outgoingTransfers } = await supabase
        .from('bet_transfers')
        .select('amount, status, is_linked')
        .eq('round_id', round.id);
      
      const activeTransfers = (outgoingTransfers || []).filter(t => t.status !== 'returned');
      const linkedTransfers = activeTransfers.filter(t => t.is_linked);
      const transferredOutAmount = linkedTransfers.reduce((sum, t) => sum + parseFloat(t.amount || '0'), 0);

      let dealerOwnVolume = 0;
      let dealerInputForOwnUsers = 0;
      let selfInputVolume = 0;
      let downstreamVolume = 0;

      for (const sub of (allSubs || [])) {
        const amount = parseFloat(sub.amount || '0');
        if (sub.source === 'transfer') {
          downstreamVolume += amount;
        } else if (sub.user_id === dealerId) {
          dealerOwnVolume += amount;
        } else if (downstreamDealerIds.has(sub.user_id)) {
          downstreamVolume += amount;
        } else if (memberIds.has(sub.user_id)) {
          if (dealerCreatedUnchangedIds.has(sub.user_id)) {
            dealerInputForOwnUsers += amount;
          } else if (sub.submitted_by_type === 'user') {
            selfInputVolume += amount;
          } else {
            selfInputVolume += amount;
          }
        } else {
          if (sub.submitted_by_type === 'user') {
            selfInputVolume += amount;
          } else {
            dealerInputForOwnUsers += amount;
          }
        }
      }

      let remainingTransfer = transferredOutAmount;
      let netDealerInputForOwnUsers = dealerInputForOwnUsers;
      let netDealerOwnVolume = dealerOwnVolume;
      let netSelfInputVolume = selfInputVolume;
      let netDownstreamVolume = downstreamVolume;

      if (remainingTransfer > 0) {
        const d = Math.min(remainingTransfer, netDealerInputForOwnUsers);
        netDealerInputForOwnUsers -= d;
        remainingTransfer -= d;
      }
      if (remainingTransfer > 0) {
        const d = Math.min(remainingTransfer, netDealerOwnVolume);
        netDealerOwnVolume -= d;
        remainingTransfer -= d;
      }
      if (remainingTransfer > 0) {
        const d = Math.min(remainingTransfer, netSelfInputVolume);
        netSelfInputVolume -= d;
        remainingTransfer -= d;
      }
      if (remainingTransfer > 0) {
        const d = Math.min(remainingTransfer, netDownstreamVolume);
        netDownstreamVolume -= d;
        remainingTransfer -= d;
      }

      const totalVolume = netDealerOwnVolume + netDealerInputForOwnUsers + netSelfInputVolume + netDownstreamVolume;
      let totalChargeableVolume = 0;
      if (totalVolume > minAmount) {
        totalChargeableVolume = totalVolume - minAmount;
      }

      let roundPending = totalChargeableVolume * (percentageRate / 100);
      if (roundPending > 0 && roundPending < minDeduction) {
        roundPending = minDeduction;
      }
      if (roundPending > maxDeduction) {
        roundPending = maxDeduction;
      }

      totalPending += roundPending;

      const upsertData = {
        round_id: round.id,
        dealer_id: dealerId,
        dealer_input_volume: netDealerOwnVolume + netDealerInputForOwnUsers,
        member_input_volume: netSelfInputVolume,
        upstream_volume: netDownstreamVolume,
        total_chargeable_volume: totalChargeableVolume,
        percentage_rate: percentageRate,
        pending_fee: roundPending,
        is_finalized: false,
        updated_at: new Date().toISOString()
      };

      await supabase.from('round_pending_credits').upsert(upsertData, { onConflict: 'round_id,dealer_id' });
    }

    await supabase.from('dealer_credits').update({ pending_deduction: totalPending, updated_at: new Date().toISOString() }).eq('dealer_id', dealerId);

  } catch (error) {
    console.error('Error updating pending deduction:', error);
  }
}

// Helper: Get Commission settings for user
function getCommissionInfo(lotterySettings: any, betType: string, lotteryType: string) {
  const lotteryKey = lotteryType === 'lao' ? 'lao' : lotteryType === 'hanoi' ? 'hanoi' : 'thai';
  const settingsKey = getBetSettingsKey(betType, lotteryKey);

  const betSettings = lotterySettings?.[lotteryKey]?.[settingsKey];
  if (betSettings?.commission !== undefined) {
    const isFixed = betSettings.isFixed || betSettings.isSet || betType === '4_set' || betType === '4_top';
    return { rate: Number(betSettings.commission), isFixed };
  }

  // Default fallback values
  if (lotteryKey === 'lao' || lotteryKey === 'hanoi') {
    if (betType === '4_top' || betType === '4_set') {
      return { rate: 25, isFixed: true };
    }
    const LAO_DEFAULTS: Record<string, number> = {
      'run_top': 10, 'run_bottom': 10,
      'pak_top': 20, 'pak_bottom': 20,
      '2_top': 20, '2_bottom': 20, '2_front': 20, '2_center': 20, '2_spread': 20, '2_run': 20,
      '3_top': 20, '3_tod': 20, '3_bottom': 20,
      '4_float': 20, '5_float': 20
    };
    return { rate: LAO_DEFAULTS[betType] !== undefined ? LAO_DEFAULTS[betType] : 20, isFixed: false };
  }

  const DEFAULT_COMMISSIONS: Record<string, number> = {
    '2_top': 15, '2_bottom': 15, '2_front': 15, '2_spread': 15,
    '3_top': 30, '3_tod': 15, '3_bottom': 15,
    'run_top': 10, 'run_bottom': 10
  };
  return { rate: DEFAULT_COMMISSIONS[betType] || 15, isFixed: false };
}

function findMatchingLimit(numberLimits: any[], betType: string, numbers: string) {
  const targetBetType = getLimitLookupBetType(betType);

  const directMatch = (numberLimits || []).find(
    (nl: any) => getLimitLookupBetType(nl.bet_type) === targetBetType && nl.numbers === numbers
  );
  if (directMatch) return directMatch;

  const reversedMatch = (numberLimits || []).find(
    (nl: any) => getLimitLookupBetType(nl.bet_type) === targetBetType &&
      nl.include_reversed &&
      Array.isArray(nl.reversed_numbers) &&
      nl.reversed_numbers.includes(numbers)
  );
  if (reversedMatch) return reversedMatch;

  if (PERMUTATION_BET_TYPES.includes(targetBetType)) {
    const normalizedNumbers = normalizeNumber(numbers, targetBetType);
    const normalizedMatch = (numberLimits || []).find(
      (nl: any) => getLimitLookupBetType(nl.bet_type) === targetBetType &&
        normalizeNumber(nl.numbers, nl.bet_type) === normalizedNumbers
    );
    if (normalizedMatch) return normalizedMatch;
  }

  return null;
}

function getEffectivePayoutPercent(limit: any, refDate: Date = new Date()): number {
  if (!limit) return 100;
  let payoutPercent = limit.payout_percent != null ? Number(limit.payout_percent) : 100;

  if (limit.time_condition && limit.time_condition.after_time && limit.time_condition.payout_percent != null) {
    const [hours, minutes] = String(limit.time_condition.after_time).split(':').map(Number);
    if (!isNaN(hours) && !isNaN(minutes)) {
      const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Bangkok',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
      }).format(refDate).split(':').map(Number);
      const currentMinutes = parts[0] * 60 + parts[1];
      const afterMinutes = hours * 60 + minutes;
      if (currentMinutes >= afterMinutes) {
        payoutPercent = Number(limit.time_condition.payout_percent) || payoutPercent;
      }
    }
  }

  return payoutPercent;
}

function parseTokenToBetType(token: string, isLaoOrHanoi: boolean): string | null {
  const clean = token.replace(/[\/\s]/g, '').trim();
  
  if (/^(ลอยบน|วิ่งบน|วิ่ง)$/.test(clean)) return 'run_top';
  if (/^(ลอยล่าง|วิ่งล่าง)$/.test(clean)) return 'run_bottom';
  if (/^(ปักบน)$/.test(clean)) return 'pak_top';
  if (/^(ปักล่าง)$/.test(clean)) return 'pak_bottom';
  
  if (/^(2ตัวบน|2บน|บน2|บน)$/.test(clean)) return '2_top';
  if (/^(2ตัวล่าง|2ล่าง|ล่าง2|ล่าง)$/.test(clean)) return '2_bottom';
  if (/^(2ตัวหน้า|2หน้า)$/.test(clean)) return '2_front';
  if (/^(2ตัวถ่าง|2ถ่าง|ถ่าง|กลาง)$/.test(clean)) return '2_center';
  if (/^(2ตัวลอย|2ลอย)$/.test(clean)) return '2_run';
  
  if (/^(3ตัวตรงชุด|3ตรงชุด|3ชุด|3ตัวตรงชุด)$/.test(clean)) return '3_set';
  if (/^(3ตัวบน|3บน|3ตัวตรง|3ตรง|ตรง)$/.test(clean)) {
    return '3_top';
  }
  if (/^(3ตัวโต๊ด|3โต๊ด|โต๊ด|โตด)$/.test(clean)) return '3_tod';
  if (/^(3ตัวล่าง|3ล่าง)$/.test(clean)) return '3_bottom';
  
  if (/^(4ตัวชุด|4ชุด)$/.test(clean)) return '4_set';
  if (/^(4ตัวลอย|4ลอย|ลอยแพ)$/.test(clean)) return '4_float';
  if (/^(5ตัวลอย|5ลอย)$/.test(clean)) return '5_float';
  
  return null;
}

function getCombinationsOf3(numbers: string): string[] {
  const result = new Set<string>();
  if (numbers.length === 4) {
    for (let i = 0; i < 4; i++) {
      const combo = (numbers.slice(0, i) + numbers.slice(i + 1)).split('').sort().join('');
      result.add(combo);
    }
  } else if (numbers.length === 5) {
    const chars = numbers.split('');
    for (let i = 0; i < 5; i++) {
      for (let j = i + 1; j < 5; j++) {
        for (let k = j + 1; k < 5; k++) {
          const combo = [chars[i], chars[j], chars[k]].sort().join('');
          result.add(combo);
        }
      }
    }
  }
  return Array.from(result);
}

interface ParsedLimit {
  numbers: string;
  betTypes: string[];
  specifiedBetTypes?: string[];
  maxAmount: number;
  payoutPercent: number;
  limitType: 'limited' | 'blocked';
  includeReversed: boolean;
  isDelete: boolean;
  isSetLimit: boolean;
  combinations3?: string[];
}

function parse1DigitShorthand(tok: string): string[] {
  const betTypes: string[] = [];
  const hasWoBo = tok.includes('วบ');
  const hasWoLo = tok.includes('วล');
  const hasPoBo = tok.includes('ปบ');
  const hasPoLo = tok.includes('ปล');
  
  if (hasWoBo) betTypes.push('run_top');
  if (hasWoLo) betTypes.push('run_bottom');
  if (hasPoBo) betTypes.push('pak_top');
  if (hasPoLo) betTypes.push('pak_bottom');
  
  let handledWo = hasWoBo || hasWoLo;
  let handledPo = hasPoBo || hasPoLo;
  
  if (tok.includes('ว') && !handledWo) {
    if (tok.includes('ล') && !hasPoLo) {
      betTypes.push('run_bottom');
    } else if (tok.includes('บ') || hasPoLo) {
      betTypes.push('run_top');
    } else {
      betTypes.push('run_top', 'run_bottom');
    }
  }
  
  if (tok.includes('ป') && !handledPo) {
    if (tok.includes('ล')) {
      betTypes.push('pak_bottom');
    } else if (tok.includes('บ')) {
      betTypes.push('pak_top');
    } else {
      betTypes.push('pak_top', 'pak_bottom');
    }
  }
  
  if (!tok.includes('ว') && !tok.includes('ป')) {
    if (tok.includes('บ')) {
      betTypes.push('run_top', 'pak_top');
    }
    if (tok.includes('ล')) {
      betTypes.push('run_bottom', 'pak_bottom');
    }
  }

  return Array.from(new Set(betTypes));
}

function parseShorthandToken(tok: string, numLen: number, specifiedBetTypes: string[]): boolean {
  let hasReverse = false;
  if (tok.includes('ก')) {
    hasReverse = true;
  }
  
  if (numLen === 1) {
    const bts = parse1DigitShorthand(tok);
    specifiedBetTypes.push(...bts);
  } else if (numLen === 2) {
    for (const char of tok) {
      if (char === 'บ') specifiedBetTypes.push('2_top');
      else if (char === 'ล') specifiedBetTypes.push('2_bottom');
      else if (char === 'ห') specifiedBetTypes.push('2_front');
      else if (char === 'ถ') specifiedBetTypes.push('2_center');
      else if (char === 'ว') specifiedBetTypes.push('2_run');
    }
  } else if (numLen === 3) {
    for (const char of tok) {
      if (char === 'บ') specifiedBetTypes.push('3_top');
      else if (char === 'ต') specifiedBetTypes.push('3_tod');
      else if (char === 'ล') specifiedBetTypes.push('3_bottom');
    }
  } else {
    for (const char of tok) {
      if (char === 'บ') specifiedBetTypes.push('2_top');
      else if (char === 'ล') specifiedBetTypes.push('2_bottom');
      else if (char === 'ต') specifiedBetTypes.push('3_tod');
      else if (char === 'ห') specifiedBetTypes.push('2_front');
      else if (char === 'ถ') specifiedBetTypes.push('2_center');
      else if (char === 'ว') specifiedBetTypes.push('2_run');
    }
  }
  return hasReverse;
}

function parseSpecificLimitLine(line: string, lotteryType: string, setPrice: number): ParsedLimit | null {
  // Ensure there is a space before the first slash if it's attached to another word (e.g. "ก/ลบ" -> "ก /ลบ")
  const firstSlash = line.indexOf('/');
  if (firstSlash > 0 && line[firstSlash - 1] !== ' ') {
    line = line.slice(0, firstSlash) + ' ' + line.slice(firstSlash);
  }

  const slashIndex = line.indexOf('/');
  if (slashIndex !== -1) {
    const prefix = line.slice(0, slashIndex);
    const suffix = line.slice(slashIndex).replace(/\s+/g, '');
    line = prefix + suffix;
  }

  const cleanLine = line.trim().replace(/\s+/g, ' ');
  if (!cleanLine) return null;

  const tokens = cleanLine.split(' ');
  if (tokens.length === 0) return null;

  const numbers = tokens[0];
  if (!/^\d+$/.test(numbers)) return null;

  let isDelete = false;
  let limitType: 'limited' | 'blocked' = 'limited';
  let payoutPercent = 100;
  let includeReversed = false;
  let isSetLimit = false;
  let rawAmount: number | null = null;
  let specifiedBetTypes: string[] = [];

  const isLaoOrHanoi = ['lao', 'hanoi'].includes(lotteryType);

  for (let i = 1; i < tokens.length; i++) {
    const tok = tokens[i].trim();
    if (!tok) continue;

    if (/^(ลบ|ยกเลิก|ไม่อั้น|เปิด|delete|remove|clear)$/i.test(tok)) {
      isDelete = true;
      continue;
    }

    if (/^(ปิด|บล็อก|block|blocked)$/i.test(tok)) {
      limitType = 'blocked';
      rawAmount = 0;
      continue;
    }

    if (/^(ก|กลับ)$/i.test(tok)) {
      includeReversed = true;
      continue;
    }

    if (tok.endsWith('%')) {
      const val = parseFloat(tok.replace('%', ''));
      if (!isNaN(val)) {
        payoutPercent = val;
      }
      continue;
    }

    if (/^\d+(ช|ชุด)$/.test(tok)) {
      isSetLimit = true;
      const val = parseFloat(tok.replace(/(ช|ชุด)/, ''));
      if (!isNaN(val)) {
        rawAmount = val;
      }
      continue;
    }

    if (tok.startsWith('/')) {
      const parts = tok.split('/');
      for (const p of parts) {
        if (!p) continue;
        if (/^(ลบ|ยกเลิก|ไม่อั้น|เปิด|delete|remove|clear)$/i.test(p)) {
          isDelete = true;
          continue;
        }
        const bt = parseTokenToBetType(p, isLaoOrHanoi);
        if (bt) {
          specifiedBetTypes.push(bt);
        } else if (/^[บลตหถวปกล]+$/i.test(p)) {
          if (parseShorthandToken(p, numbers.length, specifiedBetTypes)) {
            includeReversed = true;
          }
        }
      }
      continue;
    }

    if (/^\d+(\.\d+)?$/.test(tok)) {
      const val = parseFloat(tok);
      if (rawAmount === null) {
        rawAmount = val;
      } else if (payoutPercent === 100 && val <= 100) {
        payoutPercent = val;
      }
      continue;
    }

    const bt = parseTokenToBetType(tok, isLaoOrHanoi);
    if (bt) {
      specifiedBetTypes.push(bt);
      continue;
    }

    if (/^[บลตหถวปกล]+$/i.test(tok)) {
      if (parseShorthandToken(tok, numbers.length, specifiedBetTypes)) {
        includeReversed = true;
      }
      continue;
    }
  }

  let maxAmount = 0;
  if (!isDelete && limitType === 'limited') {
    if (rawAmount === null) {
      return null;
    }
    if (isSetLimit) {
      maxAmount = rawAmount * setPrice;
    } else {
      maxAmount = rawAmount;
    }
  }

  specifiedBetTypes = Array.from(new Set(specifiedBetTypes));
  let finalBetTypes = [...specifiedBetTypes];
  let combinations3: string[] = [];

  if (finalBetTypes.length === 0) {
    const len = numbers.length;
    if (len === 1) {
      finalBetTypes = ['run_top', 'run_bottom', 'pak_top', 'pak_bottom'];
    } else if (len === 2) {
      finalBetTypes = ['2_top', '2_bottom', '2_front', '2_center', '2_run'];
    } else if (len === 3) {
      if (lotteryType === 'thai') {
        finalBetTypes = ['3_top', '3_tod', '3_bottom'];
      } else {
        finalBetTypes = ['3_top', '3_tod', '3_bottom', '3_set'];
      }
    } else if (len === 4) {
      if (isDelete) {
        finalBetTypes = isLaoOrHanoi ? ['4_float', '4_set'] : ['4_float'];
      } else {
        if (isSetLimit) {
          finalBetTypes = ['4_set'];
        } else if (includeReversed) {
          combinations3 = getCombinationsOf3(numbers);
          finalBetTypes = ['3_top'];
        } else {
          finalBetTypes = ['4_float'];
        }
      }
    } else if (len === 5) {
      finalBetTypes = ['5_float'];
    }
  } else {
    const is3DigitType = finalBetTypes.some(bt => ['3_top', '3_tod', '3_bottom', '3_set'].includes(bt));
    if (is3DigitType && numbers.length > 3) {
      if (includeReversed) {
        combinations3 = getCombinationsOf3(numbers);
      } else {
        const last3 = numbers.slice(-3);
        return {
          numbers: last3,
          betTypes: finalBetTypes,
          specifiedBetTypes,
          maxAmount,
          payoutPercent,
          limitType,
          includeReversed,
          isDelete,
          isSetLimit
        };
      }
    }
  }

  return {
    numbers,
    betTypes: finalBetTypes,
    specifiedBetTypes,
    maxAmount,
    payoutPercent,
    limitType,
    includeReversed,
    isDelete,
    isSetLimit,
    ...(combinations3.length > 0 ? { combinations3 } : {})
  };
}

interface ParsedLayoffLine {
  numbers: string[];
  sampleLen: number;
  overrideLimit: number | null;
  maxChunk: number | null;
  includeReversed: boolean;
  betTypes: string[];
  specifiedBetTypes: string[];
}

function parseSpecificLayoffLine(line: string, lotteryType: string): ParsedLayoffLine | null {
  const cleanLine = line.trim().replace(/\s+/g, ' ');
  if (!cleanLine) return null;

  const tokens = cleanLine.split(' ');
  if (tokens.length === 0) return null;

  const rawNumbers = tokens[0];
  const numberList = rawNumbers.split(',').map(n => n.trim()).filter(n => /^\d+$/.test(n));
  if (numberList.length === 0) return null;

  const sampleLen = numberList[0].length;

  let overrideLimit: number | null = null;
  let maxChunk: number | null = null;
  let includeReversed = false;
  let specifiedBetTypes: string[] = [];

  const isLaoOrHanoi = ['lao', 'hanoi'].includes(lotteryType);

  for (let i = 1; i < tokens.length; i++) {
    const tok = tokens[i].trim();
    if (!tok) continue;

    if (/^(ก|กลับ)$/i.test(tok)) {
      includeReversed = true;
      continue;
    }

    const amtMatch = tok.match(/^(\d+(?:\.\d+)?)(?:\/(\d+(?:\.\d+)?))?$/);
    if (amtMatch) {
      const val1 = parseFloat(amtMatch[1]);
      if (!isNaN(val1) && overrideLimit === null) {
        overrideLimit = val1;
        if (amtMatch[2]) {
          const val2 = parseFloat(amtMatch[2]);
          if (!isNaN(val2)) {
            maxChunk = val2;
          }
        }
        continue;
      }
    }

    const bt = parseTokenToBetType(tok, isLaoOrHanoi);
    if (bt) {
      specifiedBetTypes.push(bt);
      continue;
    }

    if (/^[บลตหถวปกล]+$/i.test(tok)) {
      if (parseShorthandToken(tok, sampleLen, specifiedBetTypes)) {
        includeReversed = true;
      }
      continue;
    }
  }

  specifiedBetTypes = Array.from(new Set(specifiedBetTypes));
  let finalBetTypes = [...specifiedBetTypes];

  if (finalBetTypes.length === 0) {
    if (sampleLen === 1) {
      finalBetTypes = ['run_top', 'run_bottom', 'pak_top', 'pak_bottom'];
    } else if (sampleLen === 2) {
      finalBetTypes = ['2_top', '2_bottom', '2_front', '2_center', '2_run'];
    } else if (sampleLen === 3) {
      if (lotteryType === 'thai') {
        finalBetTypes = ['3_top', '3_tod', '3_bottom'];
      } else {
        finalBetTypes = ['3_top', '3_tod', '3_bottom', '3_set'];
      }
    }
  }

  return {
    numbers: numberList,
    sampleLen,
    overrideLimit,
    maxChunk,
    includeReversed,
    betTypes: finalBetTypes,
    specifiedBetTypes
  };
}

function getThaiBetTypeLabel(betType: string, lotteryType: string): string {
  const typeLower = lotteryType.toLowerCase();
  if (typeLower === 'thai') {
    const labels: Record<string, string> = {
      'run_top': 'ลอยบน', 'run_bottom': 'ลอยล่าง',
      'pak_top': 'ปักบน', 'pak_bottom': 'ปักล่าง',
      '2_top': '2 ตัวบน', '2_front': '2 ตัวหน้า', '2_center': '2 ตัวถ่าง', '2_spread': '2 ตัวถ่าง', '2_tang': '2 ตัวถ่าง', '2_run': '2 ตัวลอย', '2_bottom': '2 ตัวล่าง',
      '3_top': '3 ตัวบน', '3_tod': '3 ตัวโต๊ด', '3_bottom': '3 ตัวล่าง',
      '4_float': '4 ตัวลอย', '5_float': '5 ตัวลอย'
    };
    return labels[betType] || betType;
  } else if (typeLower === 'lao' || typeLower === 'hanoi') {
    const labels: Record<string, string> = {
      '4_set': '4 ตัวชุด', '4_a1': '4 ตัว A1', '4_b1': '4 ตัว B1', '4_c1': '4 ตัว C1', '4_small': '4 ตัวเล็ก (ล)', '4_big': '4 ตัวใหญ่ (ญ)',
      'run_top': 'ลอยบน', 'run_bottom': 'ลอยล่าง',
      'pak_top': 'ปักบน', 'pak_bottom': 'ปักล่าง',
      '2_top': '2 ตัวบน', '2_front': '2 ตัวหน้า', '2_center': '2 ตัวถ่าง', '2_spread': '2 ตัวถ่าง', '2_tang': '2 ตัวถ่าง', '2_run': '2 ตัวลอย', '2_bottom': '2 ตัวล่าง',
      '3_top': '3 ตัวตรง', '3_straight': '3 ตัวตรง', '3_tod': '3 ตัวโต๊ด', '3_tod_single': '3 ตัวโต๊ด',
      '4_float': '4 ตัวลอย', '5_float': '5 ตัวลอย'
    };
    return labels[betType] || betType;
  } else {
    const labels: Record<string, string> = {
      '2_top': '2 ตัวบน', '2_bottom': '2 ตัวล่าง'
    };
    return labels[betType] || betType;
  }
}


// Optimized helper: fetch submissions totals only for numbers involved in current bet
async function fetchTargetedSubmissionsTotals(
  roundId: string,
  numbersBeingBet: string[],
  isSetBasedLottery: boolean,
  setPrice: number = 120
): Promise<{
  currentTotals: Map<string, number>;
  currentExactSetsMap: Map<string, number>;
  current3SetTotalMap: Map<string, number>;
}> {
  const currentTotals = new Map<string, number>();
  const currentExactSetsMap = new Map<string, number>();
  const current3SetTotalMap = new Map<string, number>();

  if (!roundId || numbersBeingBet.length === 0) {
    return { currentTotals, currentExactSetsMap, current3SetTotalMap };
  }

  // 1. Fetch submissions matching the specific numbers in this bet (chunk by 100)
  const chunkSize = 100;
  const queries: Promise<any>[] = [];
  for (let i = 0; i < numbersBeingBet.length; i += chunkSize) {
    const chunk = numbersBeingBet.slice(i, i + chunkSize);
    queries.push(
      supabase
        .from('submissions')
        .select('id, bet_type, numbers, amount')
        .eq('round_id', roundId)
        .eq('is_deleted', false)
        .in('numbers', chunk)
    );
  }

  // 2. If set-based (Lao/Hanoi) and any 4-digit bets are present, also fetch 4-digit set bets
  const fourDigitBets = numbersBeingBet.filter(n => n.length === 4);
  if (isSetBasedLottery && fourDigitBets.length > 0) {
    queries.push(
      supabase
        .from('submissions')
        .select('id, bet_type, numbers, amount')
        .eq('round_id', roundId)
        .eq('is_deleted', false)
        .in('bet_type', ['4_set', '4_top'])
    );
  }

  const results = await Promise.all(queries);
  const seenIds = new Set<string>();

  for (const res of results) {
    if (res.data) {
      for (const s of res.data) {
        if (s.id && seenIds.has(s.id)) continue;
        if (s.id) seenIds.add(s.id);

        const key = `${s.bet_type}|${s.numbers}`;
        const amt = Number(s.amount || 0);
        currentTotals.set(key, (currentTotals.get(key) || 0) + amt);

        if (isSetBasedLottery && (s.bet_type === '4_set' || s.bet_type === '4_top') && s.numbers?.length === 4) {
          const sets = Math.ceil(amt / setPrice);
          currentExactSetsMap.set(s.numbers, (currentExactSetsMap.get(s.numbers) || 0) + sets);
          const last3 = s.numbers.slice(-3);
          current3SetTotalMap.set(last3, (current3SetTotalMap.get(last3) || 0) + sets);
        }
      }
    }
  }

  return { currentTotals, currentExactSetsMap, current3SetTotalMap };
}

async function fetchAllSubmissions(
  roundId: string,
  filterUserId?: string | null,
  submittedByLineUserId?: string | null
): Promise<any[]> {
  let allSubs: any[] = [];
  let page = 0;
  const pageSize = 1000;
  while (true) {
    const from = page * pageSize;
    const to = from + pageSize - 1;
    let query = supabase
      .from('submissions')
      .select('id, amount, user_id, source, submitted_by_type, commission_amount, prize_amount, is_winner, bet_type, numbers, actual_payout_percent, created_at, bill_id, bill_note, entry_id')
      .eq('round_id', roundId)
      .eq('is_deleted', false)
      .order('created_at', { ascending: false })
      .range(from, to);

    if (filterUserId) {
      query = query.eq('user_id', filterUserId);
    }
    if (submittedByLineUserId) {
      query = query.eq('submitted_by_line_user_id', submittedByLineUserId);
    }

    const { data, error } = await query;
    if (error) {
      console.error("Error fetching submissions page:", error);
      throw error;
    }
    if (!data || data.length === 0) {
      break;
    }
    allSubs.push(...data);
    if (data.length < pageSize) {
      break;
    }
    page++;
  }
  return allSubs;
}

async function fetchAllWinningSubmissions(
  roundId: string,
  filterUserId?: string | null,
  onlyWinners: boolean = true,
  submittedByLineUserId?: string | null
): Promise<any[]> {
  let allSubs: any[] = [];
  let page = 0;
  const pageSize = 1000;
  while (true) {
    const from = page * pageSize;
    const to = from + pageSize - 1;
    let query = supabase
      .from('submissions')
      .select('id, amount, user_id, prize_amount, is_winner, bet_type, numbers, actual_payout_percent, bill_id, bill_note, entry_id, display_numbers, display_amount, display_bet_type, created_at')
      .eq('round_id', roundId)
      .eq('is_deleted', false)
      .order('created_at', { ascending: true })
      .range(from, to);

    if (onlyWinners) {
      query = query.eq('is_winner', true);
    }
    if (filterUserId) {
      query = query.eq('user_id', filterUserId);
    }
    if (submittedByLineUserId) {
      query = query.eq('submitted_by_line_user_id', submittedByLineUserId);
    }

    const { data, error } = await query;
    if (error) {
      console.error("Error fetching winning submissions page:", error);
      throw error;
    }
    if (!data || data.length === 0) {
      break;
    }
    allSubs.push(...data);
    if (data.length < pageSize) {
      break;
    }
    page++;
  }
  return allSubs;
}

async function fetchActiveNumberLimits(roundId: string): Promise<any[]> {
  if (!roundId) return [];
  const { data, error } = await fetchAllRows((from, to) =>
    supabase
      .from('number_limits')
      .select('id, round_id, bet_type, numbers, payout_percent, include_reversed, reversed_numbers, time_condition, is_active, limit_type, use_default_limit, max_amount')
      .eq('round_id', roundId)
      .order('id', { ascending: true })
      .range(from, to)
  );
  if (error) {
    console.error('[fetchActiveNumberLimits] Error fetching number_limits:', error);
    return [];
  }
  return (data || []).filter((nl: any) => nl.is_active === undefined || nl.is_active === true);
}

async function calculateRoundOutgoingProfit(
  activeRound: any,
  dealerId: string,
  isAnnounced: boolean
): Promise<{
  outgoingTotalBet: number;
  outgoingTotalCommission: number;
  outgoingTotalWin: number;
  outgoingProfit: number;
  outgoingTicketCount: number;
}> {
  let outgoingTotalBet = 0;
  let outgoingTotalCommission = 0;
  let outgoingTotalWin = 0;
  let outgoingTicketCount = 0;

  const { data: transData, error: transErr } = await supabase
    .from('bet_transfers')
    .select('*')
    .eq('round_id', activeRound.id);

  if (transErr || !transData || transData.length === 0) {
    return {
      outgoingTotalBet: 0,
      outgoingTotalCommission: 0,
      outgoingTotalWin: 0,
      outgoingProfit: 0,
      outgoingTicketCount: 0
    };
  }

  const transfers = transData;
  const linkedTransfers = transfers.filter((t: any) => t.is_linked && t.target_submission_id);
  const targetSubmissionIds = linkedTransfers.map((t: any) => t.target_submission_id);

  const upstreamSubsMap: Record<string, any> = {};
  if (targetSubmissionIds.length > 0) {
    const { data: upstreamSubs } = await supabase
      .from('submissions')
      .select('id, is_winner, prize_amount, amount, bet_type')
      .in('id', targetSubmissionIds)
      .eq('is_deleted', false);

    (upstreamSubs || []).forEach((sub: any) => {
      upstreamSubsMap[sub.id] = sub;
    });
  }

  const targetRoundIds = linkedTransfers.map((t: any) => t.target_round_id).filter(Boolean);
  const upstreamRoundsMap: Record<string, any> = {};
  if (targetRoundIds.length > 0) {
    const { data: upstreamRounds } = await supabase
      .from('lottery_rounds')
      .select('id, set_prices, status, is_result_announced')
      .in('id', targetRoundIds);

    (upstreamRounds || []).forEach((r: any) => {
      upstreamRoundsMap[r.id] = r;
    });
  }

  const uniqueUpstreamDealerIds = linkedTransfers.map((t: any) => t.upstream_dealer_id).filter(Boolean);
  const userSettingsMap: Record<string, any> = {};
  if (uniqueUpstreamDealerIds.length > 0) {
    const { data: settings } = await supabase
      .from('user_settings')
      .select('*')
      .eq('user_id', dealerId)
      .in('dealer_id', uniqueUpstreamDealerIds);

    (settings || []).forEach((s: any) => {
      userSettingsMap[s.dealer_id] = s;
    });
  }

  const externalTransfers = transfers.filter((t: any) => !t.is_linked);
  const uniqueExternalDealerNames = externalTransfers.map((t: any) => t.target_dealer_name).filter(Boolean);
  const connMap: Record<string, any> = {};
  if (uniqueExternalDealerNames.length > 0) {
    const { data: connData } = await supabase
      .from('dealer_upstream_connections')
      .select('upstream_name, lottery_settings')
      .eq('dealer_id', dealerId)
      .in('upstream_name', uniqueExternalDealerNames);

    (connData || []).forEach((c: any) => {
      connMap[c.upstream_name] = c;
    });
  }

  const lotteryKey = activeRound.lottery_type === 'thai' ? 'thai' : activeRound.lottery_type === 'lao' ? 'lao' : activeRound.lottery_type === 'hanoi' ? 'hanoi' : 'thai';

  transfers.forEach((t: any) => {
    const amt = Number(t.amount || 0);
    outgoingTotalBet += amt;
    outgoingTicketCount++;

    let comm = 0;
    let betSettings: any = null;

    const settingsKey = getBetSettingsKey(t.bet_type, lotteryKey);
    if (t.is_linked && t.upstream_dealer_id) {
      const s = userSettingsMap[t.upstream_dealer_id];
      betSettings = s?.lottery_settings?.[lotteryKey]?.[settingsKey];
    } else if (!t.is_linked && t.target_dealer_name) {
      const c = connMap[t.target_dealer_name];
      betSettings = c?.lottery_settings?.[lotteryKey]?.[settingsKey];
    }

    if (t.bet_type === '4_set' || t.bet_type === '4_top') {
      const setPrice = betSettings?.setPrice || activeRound?.set_prices?.['4_top'] || 120;
      const numSets = Math.floor(amt / setPrice);
      const commRate = betSettings?.commission !== undefined ? betSettings.commission : (DEFAULT_4_SET_SETTINGS.commission || 25);
      comm = numSets * commRate;
    } else {
      let defaultComm = DEFAULT_COMMISSIONS[t.bet_type] || 15;
      if (lotteryKey === 'lao' || lotteryKey === 'hanoi') {
        const LAO_DEFAULTS: Record<string, number> = {
          'run_top': 10, 'run_bottom': 10,
          'pak_top': 20, 'pak_bottom': 20,
          '2_top': 20, '2_bottom': 20, '2_front': 20, '2_center': 20, '2_spread': 20, '2_run': 20,
          '3_top': 20, '3_tod': 20, '3_bottom': 20,
          '4_float': 20, '5_float': 20
        };
        defaultComm = LAO_DEFAULTS[t.bet_type] !== undefined ? LAO_DEFAULTS[t.bet_type] : 20;
      }
      const commissionRate = betSettings?.commission !== undefined 
        ? betSettings.commission 
        : defaultComm;
      comm = amt * (commissionRate / 100);
    }
    outgoingTotalCommission += comm;

    let win = 0;
    if (isAnnounced) {
      if (t.is_linked && t.target_submission_id) {
        const sub = upstreamSubsMap[t.target_submission_id];
        const upRound = upstreamRoundsMap[t.target_round_id];
        const isUpstreamAnnounced = upRound?.status === 'announced' && upRound?.is_result_announced;
        if (sub && sub.is_winner && isUpstreamAnnounced) {
          if (sub.bet_type === '4_set') {
            const setPrice = upRound?.set_prices?.['4_top'] || activeRound?.set_prices?.['4_top'] || 120;
            const numSets = Math.max(1, Math.floor((sub.amount || 0) / setPrice));
            win = (sub.prize_amount || 0) * numSets;
          } else {
            win = sub.prize_amount || 0;
          }
        }
      } else if (!t.is_linked) {
        const setPrice = betSettings?.setPrice || activeRound.set_prices?.['4_top'] || 120;
        const customPayout = (betSettings?.payout !== undefined && betSettings?.payout !== null && !isNaN(Number(betSettings.payout)))
          ? Number(betSettings.payout)
          : undefined;
        const res = checkTransferWin(
          t.bet_type,
          t.numbers || '',
          activeRound.winning_numbers,
          activeRound.lottery_type,
          amt,
          setPrice,
          betSettings?.prizes || DEFAULT_4_SET_SETTINGS.prizes,
          customPayout
        );
        if (res.wins) {
          win = res.payout;
        }
      }
    }
    outgoingTotalWin += win;
  });

  const outgoingProfit = outgoingTotalWin + outgoingTotalCommission - outgoingTotalBet;

  return {
    outgoingTotalBet,
    outgoingTotalCommission,
    outgoingTotalWin,
    outgoingProfit,
    outgoingTicketCount
  };
}

async function generateRoundSummaryFlex(
  activeRound: any,
  showOwnOnly: boolean,
  targetUserId: string | null = null,
  memberProfileName: string = 'Member',
  profile: any = null,
  options?: {
    hideCommission?: boolean;
    submittedByLineUserId?: string | null;
    assistantDisplayName?: string | null;
    forceShowDealerBank?: boolean;
  }
): Promise<{ summaryText: string; flexMessage: any }> {
  const dealerId = activeRound.dealer_id;
  const isAnnounced = activeRound.is_result_announced === true && !!activeRound.winning_numbers;
  const hideCommission = options?.hideCommission === true;

  // 1. Fetch Submissions (ยอดรับ)
  let submissions = [];
  let subErr = null;
  try {
    submissions = await fetchAllSubmissions(
      activeRound.id,
      showOwnOnly && targetUserId ? targetUserId : null,
      options?.submittedByLineUserId || null
    );
  } catch (err) {
    subErr = err;
  }

  if (subErr) {
    throw new Error(`เกิดข้อผิดพลาดในการดึงข้อมูลยอดรับ: ${subErr.message || subErr}`);
  }

  // Fetch profiles for users in submissions separately to avoid join errors
  const userIds = (submissions || []).map((s: any) => s.user_id).filter(Boolean);
  if (targetUserId) {
    userIds.push(targetUserId);
  }
  const uniqueUserIds = [...new Set(userIds)];
  const profilesMap: Record<string, { full_name: string; email: string; member_code: string }> = {};

  if (uniqueUserIds.length > 0) {
    const { data: profiles, error: profErr } = await supabase
      .from('profiles')
      .select('id, full_name, email, member_code')
      .in('id', uniqueUserIds);

    if (!profErr && profiles) {
      profiles.forEach((p: any) => {
        profilesMap[p.id] = {
          full_name: p.full_name || 'ไม่ระบุชื่อ',
          email: p.email || '',
          member_code: p.member_code != null ? String(p.member_code).trim() : ''
        };
      });
    }
  }

  // Calculate incoming totals
  let grandTotalBet = 0;
  let grandTotalCommission = 0;
  let grandTotalWin = 0;

  interface UserSummary {
    userId: string;
    userName: string;
    memberCode: string;
    totalBet: number;
    totalCommission: number;
    totalWin: number;
    winCount: number;
    ticketCount: number;
  }

  const userSummaries: Record<string, UserSummary> = {};

  // Fetch user_settings and active number_limits in parallel when announced
  const memberSettingsMap: Record<string, any> = {};
  const fetchSettingsPromise = (async () => {
    if (uniqueUserIds.length === 0) return;
    const roundDealerId = activeRound.dealer_id || dealerId;
    let settingsQuery = supabase
      .from('user_settings')
      .select('*')
      .in('user_id', uniqueUserIds);
    if (roundDealerId) {
      settingsQuery = settingsQuery.eq('dealer_id', roundDealerId);
    }
    const { data: memberSettings } = await settingsQuery;

    (memberSettings || []).forEach((s: any) => {
      memberSettingsMap[s.user_id] = s;
    });
  })();

  const [_, roundNumberLimits] = await Promise.all([
    fetchSettingsPromise,
    isAnnounced ? fetchActiveNumberLimits(activeRound.id) : Promise.resolve([])
  ]);

  const setPrice = activeRound?.set_prices?.['4_top'] || 120;

  (submissions || []).forEach((sub: any) => {
    const amt = Number(sub.amount || 0);
    const uSetting = memberSettingsMap[sub.user_id];
    let comm = 0;
    if (sub.commission_amount != null && !isNaN(Number(sub.commission_amount))) {
      comm = Number(sub.commission_amount);
    } else {
      const commInfo = calculateSubmissionCommission(sub, activeRound.lottery_type, uSetting, activeRound);
      comm = commInfo.commission;
    }

    let win = 0;
    if (isAnnounced) {
      if (sub.is_winner) {
        if (sub.bet_type === '4_set' || sub.bet_type === '4_top') {
          win = sub.prize_amount != null ? Number(sub.prize_amount) : 0;
        } else {
          win = sub.prize_amount != null ? Number(sub.prize_amount) : 0;
        }
      }
      if (win === 0) {
        let memberPrizeSettings = DEFAULT_4_SET_SETTINGS.prizes;
        const betKey = (activeRound.lottery_type === 'lao' || activeRound.lottery_type === 'hanoi') ? 'lao' : activeRound.lottery_type;
        if (uSetting?.lottery_settings?.[betKey]?.['4_set']?.prizes) {
          memberPrizeSettings = uSetting.lottery_settings[betKey]['4_set'].prizes;
        }
        const winResult = checkTransferWin(
          sub.bet_type,
          sub.numbers,
          activeRound.winning_numbers,
          activeRound.lottery_type,
          amt,
          setPrice,
          memberPrizeSettings
        );
        if (winResult.wins) {
          const settingsKey = getBetSettingsKey(sub.bet_type, betKey);
          const customPayout = uSetting?.lottery_settings?.[betKey]?.[settingsKey]?.payout;
          win = calculateFallbackSubmissionWin({
            sub,
            basePayout: winResult.payout,
            customPayoutRate: customPayout,
            numberLimits: roundNumberLimits
          });
        }
      }
    }
    
    grandTotalBet += amt;
    grandTotalCommission += comm;
    grandTotalWin += win;

    const userId = sub.user_id;
    if (!userSummaries[userId]) {
      const prof = profilesMap[userId] || { full_name: 'ไม่ระบุชื่อ', email: '', member_code: '' };
      userSummaries[userId] = {
        userId,
        userName: prof.full_name,
        memberCode: prof.member_code || '',
        totalBet: 0,
        totalCommission: 0,
        totalWin: 0,
        winCount: 0,
        ticketCount: 0
      };
    }
    userSummaries[userId].totalBet += amt;
    userSummaries[userId].totalCommission += comm;
    userSummaries[userId].totalWin += win;
    userSummaries[userId].ticketCount++;
    if (isAnnounced && (sub.is_winner || win > 0)) {
      userSummaries[userId].winCount++;
    }
  });

  if (showOwnOnly && targetUserId) {
    if (!userSummaries[targetUserId]) {
      const prof = profilesMap[targetUserId] || { full_name: memberProfileName, email: '', member_code: '' };
      userSummaries[targetUserId] = {
        userId: targetUserId,
        userName: memberProfileName,
        memberCode: prof.member_code || profile?.member_code || '',
        totalBet: 0,
        totalCommission: 0,
        totalWin: 0,
        winCount: 0,
        ticketCount: 0
      };
    }
  }

  const dealerProfit = grandTotalBet - grandTotalWin - grandTotalCommission;

  // Calculate outgoing totals (transfers)
  let outgoingTotalBet = 0;
  let outgoingTotalCommission = 0;
  let outgoingTotalWin = 0;
  let outgoingProfit = 0;
  let outgoingTicketCount = 0;

  if (!showOwnOnly) {
    const outRes = await calculateRoundOutgoingProfit(activeRound, dealerId, isAnnounced);
    outgoingTotalBet = outRes.outgoingTotalBet;
    outgoingTotalCommission = outRes.outgoingTotalCommission;
    outgoingTotalWin = outRes.outgoingTotalWin;
    outgoingProfit = outRes.outgoingProfit;
    outgoingTicketCount = outRes.outgoingTicketCount;
  }

  const totalCombinedProfit = dealerProfit + outgoingProfit;

  const roundedGrandTotalBet = Math.round(grandTotalBet);
  const roundedGrandTotalCommission = Math.round(grandTotalCommission);
  const roundedGrandTotalWin = Math.round(grandTotalWin);
  const roundedDealerProfit = Math.round(dealerProfit);

  const roundedOutgoingTotalBet = Math.round(outgoingTotalBet);
  const roundedOutgoingTotalCommission = Math.round(outgoingTotalCommission);
  const roundedOutgoingTotalWin = Math.round(outgoingTotalWin);
  const roundedOutgoingProfit = Math.round(outgoingProfit);

  const roundedTotalCombinedProfit = Math.round(totalCombinedProfit);

  const formatSignedMoney = (val: number, symbol = '฿') => {
    const rounded = Math.round(val);
    return rounded < 0 ? `-${symbol}${Math.abs(rounded).toLocaleString('th-TH')}` : `${symbol}${rounded.toLocaleString('th-TH')}`;
  };

  const sortedUserSummaries = Object.values(userSummaries).sort((a, b) => {
    if (b.totalBet !== a.totalBet) {
      return b.totalBet - a.totalBet;
    }
    const netA = a.totalWin - (a.totalBet - a.totalCommission);
    const netB = b.totalWin - (b.totalBet - b.totalCommission);
    return netB - netA;
  });

  let summaryText = '';
  let flexMessage: any;

  if (showOwnOnly) {
    const u = userSummaries[targetUserId!];
    const roundedBet = Math.round(u.totalBet);
    const roundedComm = Math.round(u.totalCommission);
    const roundedRemaining = roundedBet - roundedComm;
    const roundedWin = Math.round(u.totalWin);
    // When hiding commission (key-in assistant view), compute net without commission so rates remain private
    const net = hideCommission ? (roundedWin - roundedBet) : (roundedWin - roundedRemaining);
    const roundedNet = Math.round(net);

    let netLabel = '';
    let netColor = '#888888';
    if (roundedNet > 0) {
      netLabel = `ต้องเก็บ ฿${roundedNet.toLocaleString('th-TH')}`;
      netColor = '#10b981';
    } else if (roundedNet < 0) {
      netLabel = `ต้องจ่าย ฿${Math.abs(roundedNet).toLocaleString('th-TH')}`;
      netColor = '#ef4444';
    } else {
      netLabel = 'เสมอ';
      netColor = '#94a3b8';
    }

    const displayOwnName = hideCommission && options?.assistantDisplayName
      ? options.assistantDisplayName
      : u.userName;
    const memberCodeStr = !hideCommission && u.memberCode ? ` (${u.memberCode})` : '';

    const transferBankInfo = !hideCommission
      ? (isAnnounced && roundedNet !== 0
          ? await fetchTransferBankAccount(supabase, {
              dealerId: activeRound.dealer_id || dealerId,
              memberUserId: u.userId,
              memberNet: roundedNet
            })
          : (!isAnnounced && options?.forceShowDealerBank
              ? await fetchTransferBankAccount(supabase, {
                  dealerId: activeRound.dealer_id || dealerId,
                  memberUserId: u.userId,
                  memberNet: -1
                })
              : null))
      : null;
    const transferBankText = formatTransferBankText(transferBankInfo);

    summaryText = hideCommission
      ? `📊 สรุปยอดคีย์ของคุณ ${displayOwnName}\n`
      : (showOwnOnly && targetUserId !== profile?.id
          ? `📊 สรุปยอดส่งของสมาชิก ${displayOwnName}${memberCodeStr}\n`
          : `📊 สรุปยอดส่งของคุณ ${displayOwnName}${memberCodeStr}\n`);
    summaryText += `งวดวันที่: ${getRoundDisplayDate(activeRound, false)} (${LOTTERY_TYPE_NAMES[activeRound.lottery_type] || activeRound.lottery_type.toUpperCase()})\n`;
    summaryText += `--------------------------\n`;
    summaryText += `- ยอดส่งแทง: ฿${roundedBet.toLocaleString('th-TH')}\n`;
    if (!hideCommission) {
      summaryText += `- ส่วนลด/ค่าคอม: ฿${roundedComm.toLocaleString('th-TH')}\n`;
      summaryText += `- ยอดเหลือสุทธิ: ฿${roundedRemaining.toLocaleString('th-TH')}\n`;
    }
    summaryText += `- ยอดถูกรางวัล: ${isAnnounced ? `ถูก ${u.winCount} ครั้ง / ฿${roundedWin.toLocaleString('th-TH')}` : '-'}\n`;
    summaryText += `- สรุปยอดสุทธิ: ${netLabel}\n`;
    if (transferBankText) {
      summaryText += `${transferBankText}\n`;
    }
    summaryText += `--------------------------`;

    flexMessage = {
      "type": "flex",
      "altText": summaryText.trim().length > 390 ? summaryText.trim().slice(0, 387) + '...' : summaryText.trim(),
      "contents": {
        "type": "bubble",
        "size": "giga",
        "header": {
          "type": "box",
          "layout": "vertical",
          "backgroundColor": "#4f46e5",
          "paddingAll": "lg",
          "contents": [
            {
              "type": "text",
              "text": hideCommission
                ? `📊 สรุปยอดคีย์ของคุณ`
                : (showOwnOnly && targetUserId !== profile?.id ? `📊 สรุปยอดส่งของสมาชิก` : `📊 สรุปยอดส่งของคุณ`),
              "weight": "bold",
              "size": "md",
              "color": "#ffffff"
            },
            {
              "type": "text",
              "text": `งวดวันที่: ${getRoundDisplayDate(activeRound, false)} (${LOTTERY_TYPE_NAMES[activeRound.lottery_type] || activeRound.lottery_type.toUpperCase()})`,
              "size": "xs",
              "color": "#c7d2fe",
              "margin": "xs"
            },
            {
              "type": "text",
              "text": isAnnounced ? `🎉 เลขที่ออก: ${formatWinningNumbersForDisplay(activeRound.winning_numbers, activeRound.lottery_type)}` : `⏳ รอประกาศผลรางวัล`,
              "size": isAnnounced ? "sm" : "xs",
              "color": isAnnounced ? "#ffffff" : "#f59e0b",
              "margin": "xs",
              "weight": "bold"
            }
          ]
        },
        "body": {
          "type": "box",
          "layout": "vertical",
          "backgroundColor": "#f8fafc",
          "paddingAll": "md",
          "contents": [
            {
              "type": "box",
              "layout": "vertical",
              "backgroundColor": "#ffffff",
              "cornerRadius": "md",
              "paddingAll": "lg",
              "contents": [
                {
                  "type": "text",
                  "size": "md",
                  "wrap": true,
                  "contents": [
                    {
                      "type": "span",
                      "text": `คุณ ${displayOwnName}`,
                      "weight": "bold",
                      "color": "#0f172a"
                    },
                    ...(!hideCommission && u.memberCode ? [
                      {
                        "type": "span",
                        "text": ` (${u.memberCode})`,
                        "size": "xs",
                        "weight": "regular",
                        "color": "#64748b"
                      }
                    ] : [])
                  ]
                },
                {
                  "type": "separator",
                  "margin": "md",
                  "color": "#e2e8f0"
                },
                {
                  "type": "box",
                  "layout": "horizontal",
                  "margin": "md",
                  "contents": [
                    {
                      "type": "text",
                      "text": "ยอดส่งแทง:",
                      "size": "sm",
                      "color": "#64748b",
                      "flex": 4
                    },
                    {
                      "type": "text",
                      "text": `฿${roundedBet.toLocaleString('th-TH')}`,
                      "weight": "bold",
                      "size": "sm",
                      "color": "#0f172a",
                      "align": "end",
                      "flex": 7,
                      "wrap": true
                    }
                  ]
                },
                ...(!hideCommission ? [
                  {
                    "type": "box",
                    "layout": "horizontal",
                    "margin": "sm",
                    "contents": [
                      {
                        "type": "text",
                        "text": "ส่วนลด/ค่าคอม:",
                        "size": "sm",
                        "color": "#64748b",
                        "flex": 4
                      },
                      {
                        "type": "text",
                        "text": `฿${roundedComm.toLocaleString('th-TH')}`,
                        "weight": "bold",
                        "size": "sm",
                        "color": "#0f172a",
                        "align": "end",
                        "flex": 7,
                        "wrap": true
                      }
                    ]
                  },
                  {
                    "type": "box",
                    "layout": "horizontal",
                    "margin": "sm",
                    "contents": [
                      {
                        "type": "text",
                        "text": "ยอดเหลือสุทธิ:",
                        "size": "sm",
                        "color": "#64748b",
                        "flex": 4
                      },
                      {
                        "type": "text",
                        "text": `฿${roundedRemaining.toLocaleString('th-TH')}`,
                        "weight": "bold",
                        "size": "sm",
                        "color": "#10b981",
                        "align": "end",
                        "flex": 7,
                        "wrap": true
                      }
                    ]
                  }
                ] : []),
                {
                  "type": "box",
                  "layout": "horizontal",
                  "margin": "sm",
                  "contents": [
                    {
                      "type": "text",
                      "text": "ยอดถูกรางวัล:",
                      "size": "sm",
                      "color": "#64748b",
                      "flex": 4
                    },
                    {
                      "type": "text",
                      "text": isAnnounced ? `ถูก ${u.winCount} ครั้ง / ฿${roundedWin.toLocaleString('th-TH')}` : "-",
                      "weight": "bold",
                      "size": "sm",
                      "color": "#0f172a",
                      "align": "end",
                      "flex": 7,
                      "wrap": true
                    }
                  ]
                },
                {
                  "type": "separator",
                  "margin": "md",
                  "color": "#e2e8f0"
                },
                {
                  "type": "box",
                  "layout": "horizontal",
                  "margin": "md",
                  "contents": [
                    {
                      "type": "text",
                      "text": "สรุปยอดสุทธิ:",
                      "weight": "bold",
                      "size": "sm",
                      "color": "#0f172a",
                      "flex": 4
                    },
                    {
                      "type": "text",
                      "text": netLabel,
                      "weight": "bold",
                      "size": "sm",
                      "color": netColor,
                      "align": "end",
                      "flex": 7,
                      "wrap": true
                    }
                  ]
                },
                ...buildTransferBankFlexContents(transferBankInfo)
              ]
            }
          ]
        }
      }
    };
  } else {
    summaryText = `📊 สรุปงวดวันที่: ${getRoundDisplayDate(activeRound, false)} (${activeRound.lottery_name || activeRound.lottery_type.toUpperCase()})\n`;
    summaryText += `--------------------------\n`;
    summaryText += `1. ภาพรวม\n`;
    summaryText += `🟢 ยอดรับ ${submissions?.length || 0} รายการ\n`;
    summaryText += `- ยอดรวม: ฿${roundedGrandTotalBet.toLocaleString('th-TH')}\n`;
    summaryText += `- ค่าคอม: ฿${roundedGrandTotalCommission.toLocaleString('th-TH')}\n`;
    if (isAnnounced) {
      summaryText += `- จ่าย: ฿${roundedGrandTotalWin.toLocaleString('th-TH')}\n`;
      summaryText += `- กำไร: ${formatSignedMoney(roundedDealerProfit)}\n`;
    }
    summaryText += `\n🔴 ยอดส่ง ${outgoingTicketCount} รายการ\n`;
    summaryText += `- ยอดรวม: ฿${roundedOutgoingTotalBet.toLocaleString('th-TH')}\n`;
    summaryText += `- ค่าคอม: ฿${roundedOutgoingTotalCommission.toLocaleString('th-TH')}\n`;
    if (isAnnounced) {
      summaryText += `- รับ: ฿${roundedOutgoingTotalWin.toLocaleString('th-TH')}\n`;
      summaryText += `- กำไร: ${formatSignedMoney(roundedOutgoingProfit)}\n`;
    }
    if (isAnnounced) {
      summaryText += `\n💰 กำไรรวม: ${formatSignedMoney(roundedTotalCombinedProfit)}\n`;
    }
    summaryText += `--------------------------\n`;
    summaryText += `2. รายละเอียดแต่ละคน\n`;

    // Helper function to create individual member summary card box
    const createMemberSummaryBox = (u: any, idx: number) => {
      const net = Math.round(u.totalWin) - (Math.round(u.totalBet) - Math.round(u.totalCommission));
      const roundedNet = Math.round(net);
      const roundedBet = Math.round(u.totalBet);
      const roundedComm = Math.round(u.totalCommission);
      const roundedRemaining = roundedBet - roundedComm;
      const roundedWin = Math.round(u.totalWin);

      let netLabel = '';
      let netColor = '#888888';
      if (roundedNet > 0) {
        netLabel = `ต้องจ่าย ฿${roundedNet.toLocaleString('th-TH')}`;
        netColor = '#ef4444';
      } else if (roundedNet < 0) {
        netLabel = `ต้องเก็บ ฿${Math.abs(roundedNet).toLocaleString('th-TH')}`;
        netColor = '#10b981';
      } else {
        netLabel = 'เสมอ';
        netColor = '#64748b';
      }

      return {
        "type": "box",
        "layout": "vertical",
        "backgroundColor": "#ffffff",
        "cornerRadius": "md",
        "paddingAll": "md",
        "margin": "md",
        "contents": [
          {
            "type": "box",
            "layout": "horizontal",
            "contents": [
              {
                "type": "text",
                "size": "sm",
                "flex": 7,
                "wrap": true,
                "contents": [
                  {
                    "type": "span",
                    "text": `${idx + 1}. คุณ ${u.userName}`,
                    "weight": "bold",
                    "color": "#0f172a"
                  },
                  ...(u.memberCode ? [
                    {
                      "type": "span",
                      "text": ` (${u.memberCode})`,
                      "size": "xs",
                      "weight": "regular",
                      "color": "#64748b"
                    }
                  ] : [])
                ]
              },
              {
                "type": "text",
                "text": netLabel,
                "weight": "bold",
                "size": "sm",
                "color": netColor,
                "align": "end",
                "flex": 5
              }
            ]
          },
          {
            "type": "box",
            "layout": "horizontal",
            "margin": "xs",
            "contents": [
              {
                "type": "text",
                "text": `แทง: ฿${roundedBet.toLocaleString('th-TH')}`,
                "size": "xs",
                "color": "#64748b",
                "flex": 5
              },
              {
                "type": "text",
                "text": `เหลือ: ฿${roundedRemaining.toLocaleString('th-TH')}`,
                "size": "xs",
                "color": "#10b981",
                "weight": "bold",
                "align": "end",
                "flex": 6
              }
            ]
          },
          {
            "type": "box",
            "layout": "horizontal",
            "margin": "xs",
            "contents": [
              {
                "type": "text",
                "text": `คอม: ฿${roundedComm.toLocaleString('th-TH')}`,
                "size": "xs",
                "color": "#64748b",
                "flex": 5
              },
              {
                "type": "text",
                "text": isAnnounced ? `ถูก: ${u.winCount} ครั้ง/฿${roundedWin.toLocaleString('th-TH')}` : "ถูก: -",
                "size": "xs",
                "color": "#64748b",
                "align": "end",
                "flex": 6
              }
            ]
          }
        ]
      };
    };

    if (sortedUserSummaries.length === 0) {
      summaryText += `ยังไม่มียอดแทงส่งเข้ามาค่ะ\n`;
    } else {
      sortedUserSummaries.forEach((u, idx) => {
        const net = Math.round(u.totalWin) - (Math.round(u.totalBet) - Math.round(u.totalCommission));
        const roundedNet = Math.round(net);
        const roundedBet = Math.round(u.totalBet);
        const roundedComm = Math.round(u.totalCommission);
        const roundedRemaining = roundedBet - roundedComm;
        const roundedWin = Math.round(u.totalWin);

        let netLabel = '';
        if (roundedNet > 0) {
          netLabel = `ต้องจ่าย ฿${roundedNet.toLocaleString('th-TH')}`;
        } else if (roundedNet < 0) {
          netLabel = `ต้องเก็บ ฿${Math.abs(roundedNet).toLocaleString('th-TH')}`;
        } else {
          netLabel = 'เสมอ';
        }

        const memberCodeStr = u.memberCode ? ` (${u.memberCode})` : '';

        summaryText += `${idx + 1}. คุณ ${u.userName}${memberCodeStr}\n`;
        summaryText += `- ยอดแทง: ฿${roundedBet.toLocaleString('th-TH')} | ค่าคอม: ฿${roundedComm.toLocaleString('th-TH')} | เหลือ: ฿${roundedRemaining.toLocaleString('th-TH')}\n`;
        summaryText += `- ถูก/ยอดได้: ${isAnnounced ? `${u.winCount} ครั้ง/฿${roundedWin.toLocaleString('th-TH')}` : '-'}\n`;
        summaryText += `- สรุป: ${netLabel}\n\n`;
      });
    }

    const overviewBoxContents: any[] = [
      {
        "type": "text",
        "text": "1. ภาพรวมงวด",
        "weight": "bold",
        "size": "sm",
        "color": "#0f172a",
        "margin": "none"
      },
      {
        "type": "box",
        "layout": "vertical",
        "margin": "sm",
        "contents": [
          {
            "type": "text",
            "text": `🟢 ยอดรับ (${submissions?.length || 0} รายการ)`,
            "size": "xs",
            "weight": "bold",
            "color": "#10b981"
          },
          {
            "type": "box",
            "layout": "horizontal",
            "margin": "xs",
            "contents": [
              { "type": "text", "text": `รวม: ฿${roundedGrandTotalBet.toLocaleString('th-TH')}`, "size": "xs", "color": "#64748b", "flex": 1 },
              { "type": "text", "text": `คอม: ฿${roundedGrandTotalCommission.toLocaleString('th-TH')}`, "size": "xs", "color": "#64748b", "align": "end", "flex": 1 }
            ]
          },
          {
            "type": "box",
            "layout": "horizontal",
            "margin": "xs",
            "contents": [
              { "type": "text", "text": isAnnounced ? `จ่าย: ฿${roundedGrandTotalWin.toLocaleString('th-TH')}` : "จ่าย: -", "size": "xs", "color": "#64748b", "flex": 1 },
              { "type": "text", "text": isAnnounced ? `กำไร: ${formatSignedMoney(roundedDealerProfit)}` : "กำไร: -", "size": "xs", "color": isAnnounced && roundedDealerProfit >= 0 ? "#10b981" : "#ef4444", "align": "end", "flex": 1 }
            ]
          }
        ]
      },
      {
        "type": "box",
        "layout": "vertical",
        "margin": "md",
        "contents": [
          {
            "type": "text",
            "text": `🔴 ยอดส่ง (${outgoingTicketCount} รายการ)`,
            "size": "xs",
            "weight": "bold",
            "color": "#ef4444"
          },
          {
            "type": "box",
            "layout": "horizontal",
            "margin": "xs",
            "contents": [
              { "type": "text", "text": `รวม: ฿${roundedOutgoingTotalBet.toLocaleString('th-TH')}`, "size": "xs", "color": "#64748b", "flex": 1 },
              { "type": "text", "text": `คอม: ฿${roundedOutgoingTotalCommission.toLocaleString('th-TH')}`, "size": "xs", "color": "#64748b", "align": "end", "flex": 1 }
            ]
          },
          {
            "type": "box",
            "layout": "horizontal",
            "margin": "xs",
            "contents": [
              { "type": "text", "text": isAnnounced ? `รับ: ฿${roundedOutgoingTotalWin.toLocaleString('th-TH')}` : "รับ: -", "size": "xs", "color": "#64748b", "flex": 1 },
              { "type": "text", "text": isAnnounced ? `กำไร: ${formatSignedMoney(roundedOutgoingProfit)}` : "กำไร: -", "size": "xs", "color": isAnnounced && roundedOutgoingProfit >= 0 ? "#10b981" : "#ef4444", "align": "end", "flex": 1 }
            ]
          }
        ]
      }
    ];

    if (isAnnounced) {
      const isProfitPos = roundedTotalCombinedProfit >= 0;
      overviewBoxContents.push({
        "type": "box",
        "layout": "vertical",
        "margin": "lg",
        "backgroundColor": isProfitPos ? "#ecfdf5" : "#fef2f2",
        "borderColor": isProfitPos ? "#a7f3d0" : "#fecaca",
        "borderWidth": "light",
        "cornerRadius": "md",
        "paddingAll": "md",
        "contents": [
          {
            "type": "box",
            "layout": "horizontal",
            "contents": [
              {
                "type": "text",
                "text": "💰 กำไรรวมสุทธิ:",
                "weight": "bold",
                "size": "md",
                "color": isProfitPos ? "#065f46" : "#991b1b",
                "gravity": "center"
              },
              {
                "type": "text",
                "text": formatSignedMoney(roundedTotalCombinedProfit),
                "weight": "bold",
                "size": "xl",
                "align": "end",
                "color": isProfitPos ? "#059669" : "#dc2626",
                "gravity": "center"
              }
            ]
          }
        ]
      });
    }

    // Determine pagination to prevent exceeding LINE Flex 30 KB hard cap per Bubble
    const totalMembers = sortedUserSummaries.length;
    const totalCards = totalMembers <= 10
      ? 1
      : Math.min(5, 1 + Math.ceil((totalMembers - 10) / 15));

    const card1Members = totalMembers === 0
      ? [{
          "type": "text",
          "text": "ยังไม่มียอดแทงส่งเข้ามาค่ะ",
          "size": "sm",
          "color": "#64748b",
          "align": "center",
          "margin": "md"
        }]
      : sortedUserSummaries.slice(0, 10).map((u, i) => createMemberSummaryBox(u, i));

    const card1SectionTitle = totalCards > 1
      ? `2. รายละเอียดสมาชิก (หน้า 1/${totalCards})`
      : `2. รายละเอียดสมาชิก`;

    const card1: any = {
      "type": "flex",
      "altText": summaryText.trim().length > 390 ? summaryText.trim().slice(0, 387) + '...' : summaryText.trim(),
      "contents": {
        "type": "bubble",
        "size": "giga",
        "header": {
          "type": "box",
          "layout": "vertical",
          "backgroundColor": "#4f46e5",
          "paddingAll": "lg",
          "contents": [
            {
              "type": "text",
              "text": `📊 สรุปงวด (${LOTTERY_TYPE_NAMES[activeRound.lottery_type] || activeRound.lottery_type.toUpperCase()})`,
              "weight": "bold",
              "size": "md",
              "color": "#ffffff"
            },
            {
              "type": "text",
              "text": `งวดวันที่: ${getRoundDisplayDate(activeRound, false)}`,
              "size": "xs",
              "color": "#c7d2fe",
              "margin": "xs"
            },
            {
              "type": "text",
              "text": isAnnounced ? `🎉 เลขที่ออก: ${formatWinningNumbersForDisplay(activeRound.winning_numbers, activeRound.lottery_type)}` : `⏳ รอประกาศผลรางวัล`,
              "size": isAnnounced ? "sm" : "xs",
              "color": isAnnounced ? "#ffffff" : "#f59e0b",
              "margin": "xs",
              "weight": "bold"
            }
          ]
        },
        "body": {
          "type": "box",
          "layout": "vertical",
          "backgroundColor": "#f8fafc",
          "paddingAll": "md",
          "contents": [
            {
              "type": "box",
              "layout": "vertical",
              "backgroundColor": "#ffffff",
              "cornerRadius": "md",
              "paddingAll": "md",
              "contents": overviewBoxContents
            },
            {
              "type": "box",
              "layout": "vertical",
              "margin": "md",
              "contents": [
                {
                  "type": "text",
                  "text": card1SectionTitle,
                  "weight": "bold",
                  "size": "sm",
                  "color": "#0f172a"
                }
              ]
            },
            ...card1Members
          ]
        }
      }
    };

    if (totalCards === 1) {
      flexMessage = card1;
    } else {
      const cards: any[] = [card1];
      for (let p = 2; p <= totalCards; p++) {
        const start = 10 + (p - 2) * 15;
        const end = Math.min(totalMembers, start + 15);
        const batch = sortedUserSummaries.slice(start, end);
        const batchContents: any[] = batch.map((u, i) => createMemberSummaryBox(u, start + i));

        if (p === 5 && totalMembers > 70) {
          batchContents.push({
            "type": "box",
            "layout": "vertical",
            "margin": "md",
            "backgroundColor": "#fef3c7",
            "cornerRadius": "md",
            "paddingAll": "md",
            "contents": [
              {
                "type": "text",
                "text": `⚠️ แสดง 70 คนแรก (จากทั้งหมด ${totalMembers} คน)`,
                "size": "xs",
                "weight": "bold",
                "color": "#92400e"
              },
              {
                "type": "text",
                "text": "💡 ตรวจสอบสรุปรายคนได้ด้วยคำสั่ง /สรุป [รหัสสมาชิก] หรือดูรายงานเต็มบนเว็บไซต์",
                "size": "xxs",
                "color": "#b45309",
                "margin": "xs",
                "wrap": true
              }
            ]
          });
        }

        cards.push({
          "type": "flex",
          "altText": `👥 รายละเอียดสมาชิก (หน้า ${p}/${totalCards}) - งวดวันที่ ${getRoundDisplayDate(activeRound, false)}`,
          "contents": {
            "type": "bubble",
            "size": "giga",
            "header": {
              "type": "box",
              "layout": "vertical",
              "backgroundColor": "#4338ca",
              "paddingAll": "md",
              "contents": [
                {
                  "type": "text",
                  "text": `👥 รายละเอียดสมาชิก (หน้า ${p}/${totalCards})`,
                  "weight": "bold",
                  "size": "sm",
                  "color": "#ffffff"
                },
                {
                  "type": "text",
                  "text": `สมาชิกคนที่ ${start + 1} - ${end} (งวดวันที่ ${getRoundDisplayDate(activeRound, false)})`,
                  "size": "xs",
                  "color": "#c7d2fe",
                  "margin": "xs"
                }
              ]
            },
            "body": {
              "type": "box",
              "layout": "vertical",
              "backgroundColor": "#f8fafc",
              "paddingAll": "md",
              "contents": batchContents
            }
          }
        });
      }
      flexMessage = cards;
    }
  }

  return { summaryText, flexMessage };
}

async function fetchAllDealerMembers(dealerId: string): Promise<any[]> {
  let allMembers: any[] = [];
  let page = 0;
  const pageSize = 1000;
  while (true) {
    const from = page * pageSize;
    const to = from + pageSize - 1;
    const { data, error } = await supabase
      .from('user_dealer_memberships')
      .select('user_id')
      .eq('dealer_id', dealerId)
      .eq('status', 'active')
      .range(from, to);
    if (error) {
      console.error("Error fetching dealer members page:", error);
      throw error;
    }
    if (!data || data.length === 0) {
      break;
    }
    allMembers.push(...data);
    if (data.length < pageSize) {
      break;
    }
    page++;
  }
  return allMembers;
}

async function isTestRoundDeno(roundId: string): Promise<boolean> {
  if (!roundId) return false;
  try {
    const { data } = await supabase
      .from('lottery_rounds')
      .select('is_test_round')
      .eq('id', roundId)
      .maybeSingle();
    return Boolean(data?.is_test_round);
  } catch {
    return false;
  }
}

async function checkTestRoundSubmissionQuotaDeno(
  round: any,
  addingCount: number,
  addingAmount: number
): Promise<{ allowed: boolean; reason?: string }> {
  if (!round?.is_test_round || !round?.id) return { allowed: true };

  let maxItems = 50;
  let maxAmount = 5000;
  try {
    const { data: settingRows } = await supabase
      .from('system_settings')
      .select('key, value')
      .in('key', ['test_round_max_items', 'test_round_max_amount']);
    if (Array.isArray(settingRows)) {
      for (const row of settingRows) {
        const cleaned = typeof row.value === 'string' ? row.value.replace(/^"|"$/g, '').trim() : row.value;
        const parsed = Number(cleaned);
        if (Number.isFinite(parsed) && parsed >= 0) {
          if (row.key === 'test_round_max_items') maxItems = parsed;
          if (row.key === 'test_round_max_amount') maxAmount = parsed;
        }
      }
    }
  } catch (err) {
    console.warn('[line-bot] Failed reading test round limits:', err);
  }

  if (maxItems <= 0 && maxAmount <= 0) return { allowed: true };

  // Paginated fetch (respecting PostgREST 1,000-row cap)
  let currentCount = 0;
  let currentAmount = 0;
  const PAGE_SIZE = 1000;
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data: rows, error } = await supabase
      .from('submissions')
      .select('amount')
      .eq('round_id', round.id)
      .eq('is_deleted', false)
      .order('created_at', { ascending: false })
      .range(from, from + PAGE_SIZE - 1);
    if (error || !rows || rows.length === 0) break;
    currentCount += rows.length;
    for (const r of rows) currentAmount += Number(r.amount) || 0;
    if (rows.length < PAGE_SIZE) break;
  }

  if (maxItems > 0 && (currentCount + addingCount) > maxItems) {
    const remaining = Math.max(0, maxItems - currentCount);
    return {
      allowed: false,
      reason: `งวดทดลองจำกัดสูงสุด ${maxItems.toLocaleString('th-TH')} รายการต่อรอบ (ปัจจุบันมี ${currentCount.toLocaleString('th-TH')} รายการ เหลือเพิ่มได้อีก ${remaining.toLocaleString('th-TH')} รายการ)`
    };
  }

  if (maxAmount > 0 && (currentAmount + addingAmount) > maxAmount) {
    const remainingAmt = Math.max(0, maxAmount - currentAmount);
    return {
      allowed: false,
      reason: `งวดทดลองจำกัดยอดรวมสูงสุด ฿${maxAmount.toLocaleString('th-TH')} ต่อรอบ (ปัจจุบัน ฿${Math.round(currentAmount).toLocaleString('th-TH')} เหลือเพิ่มได้อีก ฿${Math.round(remainingAmt).toLocaleString('th-TH')})`
    };
  }

  return { allowed: true };
}

async function calculateRoundCreditFeeDeno(dealerId: string, roundId: string): Promise<{ fee: number; details: any }> {
  if (await isTestRoundDeno(roundId)) {
    return { fee: 0, details: { reason: 'Test round (no fee)', isTestRound: true } };
  }
  const { data: subscriptions } = await supabase
    .from('dealer_subscriptions')
    .select(`
      *,
      subscription_packages (
        id,
        billing_model,
        percentage_rate,
        min_amount_before_charge,
        min_deduction,
        max_deduction
      )
    `)
    .eq('dealer_id', dealerId)
    .in('status', ['active', 'trial'])
    .order('created_at', { ascending: false })
    .limit(1);

  const subscription = subscriptions?.[0] || null;
  const pkg = subscription?.subscription_packages;
  const billingModel = subscription?.billing_model || pkg?.billing_model;

  if (!subscription || (billingModel !== 'percentage' && billingModel !== 'profit_percentage')) {
    return { fee: 0, details: { reason: 'Not percentage billing', billingModel } };
  }

  const percentageRate = pkg?.percentage_rate || 0;
  const minAmount = pkg?.min_amount_before_charge || 0;
  const minDeduction = pkg?.min_deduction || 0;
  const maxDeduction = pkg?.max_deduction || 100000;

  const memberships = await fetchAllDealerMembers(dealerId);
  const memberUserIds = memberships.map(m => m.user_id);
  const memberIds = new Set(memberUserIds);

  let dealerCreatedUnchangedIds = new Set<string>();
  if (memberUserIds.length > 0) {
    const chunks = [];
    const chunkSize = 500;
    for (let i = 0; i < memberUserIds.length; i += chunkSize) {
      chunks.push(memberUserIds.slice(i, i + chunkSize));
    }
    for (const chunk of chunks) {
      const { data: memberProfiles } = await supabase
        .from('profiles')
        .select('id, password_changed')
        .in('id', chunk);
      
      if (memberProfiles) {
        for (const p of memberProfiles) {
          if (!p.password_changed) {
            dealerCreatedUnchangedIds.add(p.id);
          }
        }
      }
    }
  }

  const { data: downstreamConnections } = await supabase
    .from('dealer_upstream_connections')
    .select('dealer_id, status, is_blocked')
    .eq('upstream_dealer_id', dealerId);
  
  const activeDownstream = (downstreamConnections || []).filter(d => 
    (d.status === 'active' || !d.status) && !d.is_blocked
  );
  const downstreamDealerIds = new Set(activeDownstream.map(d => d.dealer_id));

  const allSubs = await fetchAllSubmissions(roundId);

  const { data: outgoingTransfers } = await supabase
    .from('bet_transfers')
    .select('amount, status, is_linked')
    .eq('round_id', roundId);
  
  const activeTransfers = (outgoingTransfers || []).filter(t => t.status !== 'returned');
  const linkedTransfers = activeTransfers.filter(t => t.is_linked);
  const transferredOutAmount = linkedTransfers.reduce((sum, t) => sum + parseFloat(t.amount || '0'), 0);

  let dealerOwnVolume = 0;
  let dealerInputForOwnUsers = 0;
  let selfInputVolume = 0;
  let downstreamVolume = 0;

  for (const sub of allSubs) {
    const amount = parseFloat(sub.amount || '0');
    if (sub.source === 'transfer') {
      downstreamVolume += amount;
    } else if (sub.user_id === dealerId) {
      dealerOwnVolume += amount;
    } else if (downstreamDealerIds.has(sub.user_id)) {
      downstreamVolume += amount;
    } else if (memberIds.has(sub.user_id)) {
      if (dealerCreatedUnchangedIds.has(sub.user_id)) {
        dealerInputForOwnUsers += amount;
      } else {
        selfInputVolume += amount;
      }
    } else {
      if (sub.submitted_by_type === 'user') {
        selfInputVolume += amount;
      } else {
        dealerInputForOwnUsers += amount;
      }
    }
  }

  let remainingTransfer = transferredOutAmount;
  let netDealerInputForOwnUsers = dealerInputForOwnUsers;
  let netDealerOwnVolume = dealerOwnVolume;
  let netSelfInputVolume = selfInputVolume;
  let netDownstreamVolume = downstreamVolume;

  if (remainingTransfer > 0) {
    const d = Math.min(remainingTransfer, netDealerInputForOwnUsers);
    netDealerInputForOwnUsers -= d;
    remainingTransfer -= d;
  }
  if (remainingTransfer > 0) {
    const d = Math.min(remainingTransfer, netDealerOwnVolume);
    netDealerOwnVolume -= d;
    remainingTransfer -= d;
  }
  if (remainingTransfer > 0) {
    const d = Math.min(remainingTransfer, netSelfInputVolume);
    netSelfInputVolume -= d;
    remainingTransfer -= d;
  }
  if (remainingTransfer > 0) {
    const d = Math.min(remainingTransfer, netDownstreamVolume);
    netDownstreamVolume -= d;
    remainingTransfer -= d;
  }

  const totalVolume = netDealerOwnVolume + netDealerInputForOwnUsers + netSelfInputVolume + netDownstreamVolume;
  let totalChargeableVolume = 0;
  if (totalVolume > minAmount) {
    totalChargeableVolume = totalVolume - minAmount;
  }

  let fee = totalChargeableVolume * (percentageRate / 100);
  if (fee > 0 && fee < minDeduction) fee = minDeduction;
  if (fee > maxDeduction) fee = maxDeduction;

  return {
    fee,
    details: {
      billingModel,
      dealerOwnVolume: netDealerOwnVolume,
      dealerInputForOwnUsers: netDealerInputForOwnUsers,
      selfInputVolume: netSelfInputVolume,
      downstreamVolume: netDownstreamVolume,
      transferredOutAmount,
      totalChargeableVolume,
      percentageRate,
      minAmount,
      minDeduction,
      maxDeduction
    }
  };
}

async function deductAdditionalCreditForRoundDeno(dealerId: string, roundId: string, previouslyCharged: number): Promise<{ success: boolean; amountDeducted: number; message: string }> {
  try {
    const { fee: currentFee } = await calculateRoundCreditFeeDeno(dealerId, roundId);
    const additionalAmount = Math.max(0, currentFee - previouslyCharged);

    if (additionalAmount <= 0) {
      return {
        success: true,
        amountDeducted: 0,
        message: 'ไม่มียอดเครดิตที่ต้องตัดเพิ่ม'
      };
    }

    const { data: creditData } = await supabase
      .from('dealer_credits')
      .select('balance')
      .eq('dealer_id', dealerId)
      .single();

    const currentBalance = creditData?.balance || 0;
    const actualDeduction = Math.min(additionalAmount, currentBalance);

    if (actualDeduction > 0) {
      const { error: updateError } = await supabase
        .from('dealer_credits')
        .update({
          balance: currentBalance - actualDeduction,
          updated_at: new Date().toISOString()
        })
        .eq('dealer_id', dealerId);

      if (updateError) throw updateError;

      await supabase
        .from('credit_transactions')
        .insert({
          dealer_id: dealerId,
          transaction_type: 'deduction',
          amount: -actualDeduction,
          balance_after: currentBalance - actualDeduction,
          reference_type: 'round',
          reference_id: roundId,
          description: `ค่าธรรมเนียมเพิ่มเติมจากการแก้ไขงวด (LINE Bot)`,
          metadata: { type: 'additional_deduction', currentFee, previouslyCharged }
        });
    }

    await supabase
      .from('lottery_rounds')
      .update({
        charged_credit_amount: currentFee
      })
      .eq('id', roundId);

    if (actualDeduction > 0) {
      try {
        const { data: rd } = await supabase.from('lottery_rounds').select('lottery_type').eq('id', roundId).maybeSingle();
        await supabase.rpc('process_dealer_referral_commission', {
          p_dealer_id: dealerId,
          p_round_id: roundId,
          p_lottery_type: rd?.lottery_type || null,
          p_system_revenue: actualDeduction
        });
      } catch (refErr) {
        console.error('Error processing referral commission in deductAdditionalCreditForRoundDeno:', refErr);
      }
    }

    return {
      success: true,
      amountDeducted: actualDeduction,
      message: actualDeduction > 0 
        ? `ตัดเครดิตเพิ่ม ฿${actualDeduction.toLocaleString('th-TH', {minimumFractionDigits: 2})}` 
        : 'ไม่มียอดเครดิตที่ต้องตัดเพิ่ม'
    };
  } catch (error: any) {
    console.error('Error in deductAdditionalCreditForRoundDeno:', error);
    return {
      success: false,
      amountDeducted: 0,
      message: 'เกิดข้อผิดพลาดในการตัดเครดิต: ' + error.message
    };
  }
}

async function deductProfitBasedCreditDeno(dealerId: string, roundId: string, previousPendingAmount: number): Promise<{ success: boolean; amountDeducted: number; profitAmount: number; message: string }> {
  try {
    if (await isTestRoundDeno(roundId)) {
      return {
        success: true,
        amountDeducted: 0,
        profitAmount: 0,
        message: 'งวดทดลอง ไม่มีการหักเครดิต'
      };
    }
    const { data: subscriptions } = await supabase
      .from('dealer_subscriptions')
      .select(`
        *,
        subscription_packages (
          id,
          billing_model,
          percentage_rate,
          profit_percentage_rate,
          min_amount_before_charge,
          min_deduction,
          max_deduction
        )
      `)
      .eq('dealer_id', dealerId)
      .in('status', ['active', 'trial'])
      .order('created_at', { ascending: false })
      .limit(1);

    const subscription = subscriptions?.[0] || null;
    const pkg = subscription?.subscription_packages;
    const billingModel = subscription?.billing_model || pkg?.billing_model;

    if (!subscription || billingModel !== 'profit_percentage') {
      return {
        success: true,
        amountDeducted: 0,
        profitAmount: 0,
        message: 'Not profit_percentage billing'
      };
    }

    const profitPercentageRate = pkg?.profit_percentage_rate || 0;
    const minDeduction = pkg?.min_deduction || 0;
    const maxDeduction = pkg?.max_deduction || 100000;

    const { data: roundData } = await supabase
      .from('lottery_rounds')
      .select('lottery_type, set_prices, winning_numbers')
      .eq('id', roundId)
      .single();

    if (!roundData) {
      return { success: false, amountDeducted: 0, profitAmount: 0, message: 'Round not found' };
    }

    const allSubs = await fetchAllSubmissions(roundId);

    let incomingTotalBet = 0;
    let incomingTotalCommission = 0;
    let incomingTotalPayout = 0;
    for (const sub of allSubs) {
      incomingTotalBet += parseFloat(sub.amount || '0');
      incomingTotalCommission += parseFloat(sub.commission_amount || '0');
      if (sub.is_winner) {
        if (sub.bet_type === '4_set') {
          const setPrice = roundData?.set_prices?.['4_top'] || 120;
          const numSets = Math.max(1, Math.floor(parseFloat(sub.amount || '0') / setPrice));
          incomingTotalPayout += parseFloat(sub.prize_amount || '0') * numSets;
        } else {
          incomingTotalPayout += parseFloat(sub.prize_amount || '0');
        }
      }
    }
    const dealerProfit = incomingTotalBet - incomingTotalPayout - incomingTotalCommission;

    const { data: outgoingTransfers } = await supabase
      .from('bet_transfers')
      .select('amount, status, target_submission_id, is_linked, bet_type, numbers')
      .eq('round_id', roundId);
    
    const activeOutgoing = (outgoingTransfers || []).filter((t: any) => t.status !== 'returned');
    const outgoingBetAmount = activeOutgoing.reduce((sum: number, t: any) => sum + parseFloat(t.amount || '0'), 0);

    let outgoingTotalWin = 0;
    let outgoingTotalCommission = 0;

    const linkedOutgoing = activeOutgoing.filter((t: any) => t.target_submission_id);
    if (linkedOutgoing.length > 0) {
      const targetSubIds = linkedOutgoing.map((t: any) => t.target_submission_id);
      const { data: targetSubs } = await supabase
        .from('submissions')
        .select('id, amount, prize_amount, is_winner, bet_type')
        .in('id', targetSubIds)
        .eq('is_deleted', false);

      const targetSubsMap = (targetSubs || []).reduce((map: any, s: any) => {
        map[s.id] = s;
        return map;
      }, {});

      for (const t of linkedOutgoing) {
        const ts = targetSubsMap[t.target_submission_id];
        if (ts) {
          if (ts.is_winner) {
            if (ts.bet_type === '4_set') {
              const setPrice = roundData?.set_prices?.['4_top'] || 120;
              const numSets = Math.max(1, Math.floor(parseFloat(ts.amount || '0') / setPrice));
              outgoingTotalWin += parseFloat(ts.prize_amount || '0') * numSets;
            } else {
              outgoingTotalWin += parseFloat(ts.prize_amount || '0');
            }
          }
          let commRate = DEFAULT_COMMISSIONS[ts.bet_type] || 15;
          if (roundData.lottery_type === 'lao' || roundData.lottery_type === 'hanoi') {
            const LAO_DEFAULTS: Record<string, number> = {
              'run_top': 10, 'run_bottom': 10,
              'pak_top': 20, 'pak_bottom': 20,
              '2_top': 20, '2_bottom': 20, '2_front': 20, '2_center': 20, '2_spread': 20, '2_run': 20,
              '3_top': 20, '3_tod': 20, '3_bottom': 20,
              '4_float': 20, '5_float': 20
            };
            commRate = LAO_DEFAULTS[ts.bet_type] !== undefined ? LAO_DEFAULTS[ts.bet_type] : 20;
          }
          outgoingTotalCommission += parseFloat(ts.amount || '0') * (commRate / 100);
        }
      }
    }

    const externalOutgoing = activeOutgoing.filter((t: any) => !t.target_submission_id);
    const uniqueExtDealers = externalOutgoing.map((t: any) => t.target_dealer_name).filter(Boolean);
    const extConnMap: Record<string, any> = {};
    if (uniqueExtDealers.length > 0) {
      const { data: conns } = await supabase
        .from('dealer_upstream_connections')
        .select('upstream_name, lottery_settings')
        .eq('dealer_id', dealerId)
        .in('upstream_name', uniqueExtDealers);
      (conns || []).forEach((c: any) => {
        extConnMap[c.upstream_name] = c;
      });
    }

    const lotteryKey = roundData.lottery_type === 'thai' ? 'thai' : roundData.lottery_type === 'lao' ? 'lao' : roundData.lottery_type === 'hanoi' ? 'hanoi' : 'thai';
    for (const t of externalOutgoing) {
      const settingsKey = getBetSettingsKey(t.bet_type, lotteryKey);
      const c = t.target_dealer_name ? extConnMap[t.target_dealer_name] : null;
      const betSettings = c?.lottery_settings?.[lotteryKey]?.[settingsKey];

      let commRate = DEFAULT_COMMISSIONS[t.bet_type] || 15;
      if (roundData.lottery_type === 'lao' || roundData.lottery_type === 'hanoi') {
        const LAO_DEFAULTS: Record<string, number> = {
          'run_top': 10, 'run_bottom': 10,
          'pak_top': 20, 'pak_bottom': 20,
          '2_top': 20, '2_bottom': 20, '2_front': 20, '2_center': 20, '2_spread': 20, '2_run': 20,
          '3_top': 20, '3_tod': 20, '3_bottom': 20,
          '4_float': 20, '5_float': 20
        };
        commRate = LAO_DEFAULTS[t.bet_type] !== undefined ? LAO_DEFAULTS[t.bet_type] : 20;
      }
      const commissionRate = betSettings?.commission !== undefined ? betSettings.commission : commRate;
      outgoingTotalCommission += parseFloat(t.amount || '0') * (commissionRate / 100);

      const setPrice = betSettings?.setPrice || roundData?.set_prices?.['4_top'] || 120;
      const customPayout = (betSettings?.payout !== undefined && betSettings?.payout !== null && !isNaN(Number(betSettings.payout)))
        ? Number(betSettings.payout)
        : undefined;
      const res = checkTransferWin(
        t.bet_type,
        t.numbers || '',
        roundData.winning_numbers,
        roundData.lottery_type,
        parseFloat(t.amount || '0'),
        setPrice,
        betSettings?.prizes || DEFAULT_4_SET_SETTINGS.prizes,
        customPayout
      );
      if (res.wins) {
        outgoingTotalWin += res.payout;
      }
    }

    const outgoingProfit = outgoingTotalWin + outgoingTotalCommission - outgoingBetAmount;
    const totalProfit = dealerProfit + outgoingProfit;

    const { data: existingDeductions } = await supabase
      .from('credit_transactions')
      .select('id, amount')
      .eq('dealer_id', dealerId)
      .eq('reference_id', roundId)
      .eq('reference_type', 'round')
      .eq('transaction_type', 'deduction')
      .not('metadata->>type', 'eq', 'profit_percentage_deduction');

    const previouslyDeducted = (existingDeductions || []).reduce(
      (sum, t) => sum + Math.abs(parseFloat(t.amount || '0')), 0
    );
    const refundAmount = Math.max(previousPendingAmount, previouslyDeducted);

    const { data: creditData } = await supabase
      .from('dealer_credits')
      .select('balance, pending_deduction, outstanding_debt')
      .eq('dealer_id', dealerId)
      .single();

    const currentBalance = creditData?.balance || 0;
    const currentPending = creditData?.pending_deduction || 0;
    const currentDebt = creditData?.outstanding_debt || 0;

    let newBalance = currentBalance + refundAmount;
    let newPending = Math.max(0, currentPending - refundAmount);

    let profitFee = 0;
    if (totalProfit > 0) {
      profitFee = totalProfit * (profitPercentageRate / 100);
      if (profitFee > 0 && profitFee < minDeduction) profitFee = minDeduction;
      if (profitFee > maxDeduction) profitFee = maxDeduction;
    }

    let newOutstandingDebt = currentDebt;
    let shortfall = 0;
    let shouldBlock = false;
    if (profitFee > 0) {
      if (newBalance >= profitFee) {
        newBalance = Math.round((newBalance - profitFee) * 100) / 100;
      } else {
        shortfall = Math.round((profitFee - Math.max(newBalance, 0)) * 100) / 100;
        newBalance = newBalance > 0 ? 0 : newBalance;
        newOutstandingDebt = Math.round((currentDebt + shortfall) * 100) / 100;
        if (shortfall > 0) shouldBlock = true;
      }
    }

    await supabase
      .from('dealer_credits')
      .update({
        balance: newBalance,
        pending_deduction: newPending,
        outstanding_debt: newOutstandingDebt,
        ...(shouldBlock ? {
          is_blocked: true,
          blocked_reason: 'insufficient_credit',
          blocked_at: new Date().toISOString()
        } : {}),
        updated_at: new Date().toISOString()
      })
      .eq('dealer_id', dealerId);

    if (refundAmount > 0) {
      await supabase
        .from('credit_transactions')
        .insert({
          dealer_id: dealerId,
          transaction_type: 'refund',
          amount: refundAmount,
          balance_after: newBalance + profitFee,
          reference_type: 'round',
          reference_id: roundId,
          description: `คืนเครดิตค่าธรรมเนียมทันที (ก่อนคำนวณกำไร) (LINE Bot)`,
          metadata: { type: 'profit_percentage_refund', refundAmount, previousPendingAmount }
        });
    }

    if (profitFee > 0) {
      await supabase
        .from('credit_transactions')
        .insert({
          dealer_id: dealerId,
          transaction_type: 'deduction',
          amount: -profitFee,
          balance_after: newBalance,
          reference_type: 'round',
          reference_id: roundId,
          description: `ค่าบริการจากกำไร (${profitPercentageRate}%) (LINE Bot)`,
          metadata: {
            type: 'profit_percentage_deduction',
            profit: totalProfit,
            profitPercentageRate,
            profitFee
          }
        });
    }

    await supabase
      .from('lottery_rounds')
      .update({ charged_credit_amount: profitFee })
      .eq('id', roundId);

    if (profitFee > 0) {
      try {
        const { data: rd } = await supabase.from('lottery_rounds').select('lottery_type').eq('id', roundId).maybeSingle();
        await supabase.rpc('process_dealer_referral_commission', {
          p_dealer_id: dealerId,
          p_round_id: roundId,
          p_lottery_type: rd?.lottery_type || null,
          p_system_revenue: profitFee
        });
      } catch (refErr) {
        console.error('Error processing referral commission in deductProfitBasedCreditDeno:', refErr);
      }
    }

    await supabase
      .from('round_pending_credits')
      .delete()
      .eq('round_id', roundId)
      .eq('dealer_id', dealerId);

    return {
      success: true,
      amountDeducted: profitFee,
      profitAmount: totalProfit,
      message: totalProfit > 0
        ? `ตัดเครดิตจากกำไร ฿${profitFee.toLocaleString('th-TH', {minimumFractionDigits: 2})} (กำไร ฿${totalProfit.toLocaleString('th-TH', {minimumFractionDigits: 2})} × ${profitPercentageRate}%)`
        : 'ไม่มีกำไร ไม่ตัดเครดิต'
    };
  } catch (error: any) {
    console.error('Error in deductProfitBasedCreditDeno:', error);
    return {
      success: false,
      amountDeducted: 0,
      profitAmount: 0,
      message: 'เกิดข้อผิดพลาดในการตัดเครดิต: ' + error.message
    };
  }
}

// Helper: Build the red "ปิดรับแทงแล้ว" Flex message for a round
function buildCloseFlexMessage(round: any): Record<string, any> {
  const lotteryType = (round?.lottery_type || '').toString()
  const dateText = getRoundDisplayDate(round, false)
  const titleLine = `${round?.lottery_name || lotteryType.toUpperCase()} - งวดวันที่ ${dateText}`
  return {
    "type": "flex",
    "altText": `🔴 ปิดรับแทง ${lotteryType.toUpperCase()} งวดวันที่ ${dateText}`,
    "contents": {
      "type": "bubble",
      "size": "mega",
      "body": {
        "type": "box",
        "layout": "vertical",
        "backgroundColor": "#dc2626",
        "paddingAll": "xxl",
        "justifyContent": "center",
        "alignItems": "center",
        "contents": [
          {
            "type": "box",
            "layout": "vertical",
            "backgroundColor": "#ffffff",
            "cornerRadius": "100px",
            "width": "140px",
            "height": "140px",
            "justifyContent": "center",
            "alignItems": "center",
            "contents": [
              { "type": "text", "text": "ปิด", "weight": "bold", "size": "3xl", "color": "#dc2626", "align": "center" }
            ]
          },
          { "type": "text", "text": "ปิดรับแทงแล้ว", "weight": "bold", "size": "xl", "color": "#ffffff", "align": "center", "margin": "xl" },
          { "type": "text", "text": titleLine, "size": "sm", "color": "#fecaca", "align": "center", "margin": "md", "wrap": true }
        ]
      }
    }
  }
}

interface HandleSlipParams {
  groupId: string;
  userId: string;
  messageId: string;
  replyToken: string;
}

async function handleLineSlipMessage({
  groupId,
  userId,
  messageId,
  replyToken
}: HandleSlipParams): Promise<string> {
  try {
    // Only process if in a group or room
    if (!groupId || (!groupId.startsWith('C') && !groupId.startsWith('R'))) {
      return `[SLIP] Ignored: not a group or room (${groupId})`;
    }

    // 1. Concurrently fetch group link AND download image content from LINE Messaging API
    const [groupLinkRes, imageBytes] = await Promise.all([
      supabase
        .from('line_groups')
        .select('id, dealer_id, group_name, lottery_type, settlement_mode, is_active')
        .eq('line_group_id', groupId)
        .eq('is_active', true)
        .maybeSingle(),
      fetchLineMessageImage(LINE_CHANNEL_ACCESS_TOKEN, messageId)
    ]);

    const groupLink = groupLinkRes.data;
    if (!groupLink || !groupLink.dealer_id) {
      return `[SLIP] Group ${groupId} is not bound or is inactive in line_groups`;
    }

    if (!imageBytes) {
      const err = `[SLIP] Failed to download image ${messageId} from LINE API (tokenLen=${LINE_CHANNEL_ACCESS_TOKEN?.length || 0})`;
      console.warn(err);
      return err;
    }

    const dealerId = groupLink.dealer_id;
    const settlementMode = groupLink.settlement_mode || 'auto';

    // 2. Concurrently fetch dealer slip settings, dealer bank accounts, and member profile
    const [dealerProfileRes, dealerAccountsRes, memberProfileRes] = await Promise.all([
      supabase
        .from('profiles')
        .select('auto_slip_verification_enabled, slip_provider, slipok_api_key, slipok_branch_id, slip_tolerance_amount, slip_tolerance_mode')
        .eq('id', dealerId)
        .maybeSingle(),
      supabase
        .from('dealer_bank_accounts')
        .select('bank_name, bank_account, account_name, is_default')
        .eq('dealer_id', dealerId),
      supabase
        .from('profiles')
        .select('id, full_name, member_code')
        .eq('line_user_id', userId)
        .maybeSingle()
    ]);

    const dealerProfile = dealerProfileRes.data;
    const dealerAccounts = dealerAccountsRes.data || [];
    let memberProfile = memberProfileRes.data;

    if (!dealerProfile || !dealerProfile.auto_slip_verification_enabled || !dealerProfile.slipok_api_key) {
      return `[SLIP] Dealer ${dealerId} slip verification disabled (enabled=${dealerProfile?.auto_slip_verification_enabled}, hasKey=${!!dealerProfile?.slipok_api_key})`;
    }

    // Check if sender is a key-in assistant without summary/financial permissions
    const { data: slipAssistant } = await supabase
      .from('member_line_assistants')
      .select('id, profile_id, can_view_summary')
      .eq('dealer_id', dealerId)
      .eq('line_user_id', userId)
      .eq('is_active', true)
      .maybeSingle();

    if (slipAssistant && !slipAssistant.can_view_summary) {
      return `[SLIP] Ignored image from key-in-only assistant ${userId} (profile=${slipAssistant.profile_id})`;
    }

    // Fallback: check line_group_members in this group if direct lookup was not found
    if (!memberProfile && groupId) {
      const { data: groupMember } = await supabase
        .from('line_group_members')
        .select('user_id, profiles:user_id(id, full_name, member_code)')
        .eq('line_group_id', groupId)
        .eq('line_user_id', userId)
        .maybeSingle();

      if (groupMember?.profiles) {
        memberProfile = groupMember.profiles as any;
      }
    }

    // 3. OVERLAPPING OPTIMIZATION:
    // Call SlipOK API AND concurrently pre-fetch member payment history, user round history, and recent rounds!
    // Since SlipOK takes 3-8 seconds, pre-fetching during this window means 100% of DB data is ready the instant SlipOK returns!
    const slipOkPromise = verifySlipWithSlipOk(
      imageBytes,
      dealerProfile.slipok_api_key,
      dealerProfile.slipok_branch_id
    );

    const historyPreloadPromise = memberProfile ? Promise.all([
      fetchAllRows(
        (from, to) => supabase
          .from('member_round_payments')
          .select('round_id, round_date, lottery_type, amount, direction, payment_type, created_at')
          .eq('dealer_id', dealerId)
          .eq('user_id', memberProfile.id)
          .order('created_at', { ascending: false })
          .range(from, to)
      ),
      fetchAllRows(
        (from, to) => supabase
          .from('user_round_history')
          .select('round_id, round_date, lottery_type, total_amount, total_commission, total_winnings, created_at')
          .eq('dealer_id', dealerId)
          .eq('user_id', memberProfile.id)
          .eq('lottery_type', groupLink.lottery_type)
          .order('created_at', { ascending: false })
          .range(from, to)
      ),
      supabase
        .from('lottery_rounds')
        .select('id, lottery_type, lottery_name, round_date, close_time, status, is_result_announced')
        .eq('dealer_id', dealerId)
        .eq('lottery_type', groupLink.lottery_type)
        .is('dealer_deleted_at', null)
        .is('audit_locked_at', null)
        .or('status.eq.announced,is_result_announced.eq.true')
        .order('close_time', { ascending: false })
        .limit(15)
    ]) : Promise.resolve([ { data: [] }, { data: [] }, { data: [] } ] as any);

    const [slipRes, historyResults] = await Promise.all([
      slipOkPromise,
      historyPreloadPromise
    ]);

    const [paymentsRes, historiesRes, recentRoundsRes] = historyResults;

    // 4. Handle SlipOK responses
    // 4.1 Handle duplicate slip detected by SlipOK (Code 1012 or message contains สลิปซ้ำ)
    if (slipRes.code === 1012 || (slipRes.message && slipRes.message.includes('สลิปซ้ำ'))) {
      const transRef = slipRes.data?.transRef || '';
      if (transRef) {
        const { data: existingSlip } = await supabase
          .from('used_slips')
          .select('id, trans_ref, used_at')
          .eq('dealer_id', dealerId)
          .eq('trans_ref', transRef)
          .maybeSingle();

        if (existingSlip) {
          const isBankMatch = slipRes.data?.receiver ? isReceiverMatchingDealer(slipRes.data.receiver, dealerAccounts) : true;
          if (!isBankMatch) {
            return `[SLIP] Duplicate slip ${transRef} receiver does not match dealer accounts, silent ignore`;
          }
          const dupMsg = formatSlipSettlementLineMessage({
            status: 'duplicate_slip',
            transRef,
            transferDateText: existingSlip.used_at ? new Date(existingSlip.used_at).toLocaleDateString('th-TH') : ''
          });
          await sendLineReply(replyToken, dupMsg, groupId);
          return `[SLIP] SlipOK detected duplicate slip (code 1012), already recorded in used_slips`;
        }
      }

      if (!slipRes.data || !transRef) {
        return `[SLIP] SlipOK detected duplicate slip (code 1012) without valid data, silent ignore`;
      }
      console.log(`[SLIP] SlipOK returned duplicate (1012) for ${transRef}, but slip was not yet recorded in used_slips. Continuing settlement.`);
      slipRes.success = true;
    }

    // 4.2 If SlipOK says unsuccessful (no QR, delay, receiver mismatch, invalid bank data, unreadable, etc.)
    // Strict domain rule: ALWAYS stay completely silent unless it is a confirmed transfer to the dealer in SlipOK!
    if (!slipRes.success || !slipRes.data) {
      return `[SLIP] SlipOK unsuccessful (${slipRes.code || 'unknown'}): ${slipRes.message || 'no data'}, silent ignore`;
    }

    const slipData = slipRes.data;
    const transRef = slipData.transRef;
    const slipAmount = Number(slipData.amount) || 0;

    if (!transRef || slipAmount <= 0) {
      const msg = `[SLIP] Slip missing transRef or amount: transRef=${transRef}, amount=${slipAmount}`;
      console.warn(msg);
      return msg;
    }

    // 5. Verify receiver bank account against dealer's configured bank accounts FIRST
    const isBankMatch = isReceiverMatchingDealer(slipData.receiver, dealerAccounts);
    if (!isBankMatch) {
      const recAcc = slipData.receiver?.account?.value || '';
      const recName = slipData.receiver?.displayName || slipData.receiver?.name || '';
      return `[SLIP] Receiver ${recName} ${recAcc} does not match any dealer bank accounts, silent ignore (likely dealer payout to member)`;
    }

    // 6. Check if member profile is linked
    if (!memberProfile) {
      const unlinkedMsg = formatSlipSettlementLineMessage({
        status: 'unlinked_member',
        slipAmount,
        senderLineUserId: userId
      });
      await sendLineReply(replyToken, unlinkedMsg, groupId);
      return `[SLIP] Valid slip (฿${slipAmount}) but sender ${userId} is not linked to any member profile`;
    }

    // 7. Check duplicate slip in used_slips table
    const { data: existingSlip } = await supabase
      .from('used_slips')
      .select('id, trans_ref, used_at')
      .eq('dealer_id', dealerId)
      .eq('trans_ref', transRef)
      .maybeSingle();

    if (existingSlip) {
      const dupMsg = formatSlipSettlementLineMessage({
        status: 'duplicate_slip',
        transRef,
        transferDateText: existingSlip.used_at ? new Date(existingSlip.used_at).toLocaleDateString('th-TH') : ''
      });
      await sendLineReply(replyToken, dupMsg, groupId);
      return;
    }

    const memberName = memberProfile.full_name || 'สมาชิก';
    const memberCode = memberProfile.member_code || '';
    const lotteryTypeName = LOTTERY_TYPE_NAMES[groupLink.lottery_type] || groupLink.lottery_type;
    const todayStr = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' });

    // 8. Process settlement based on settlementMode
    const allPayments = paymentsRes?.data || [];
    const pastHistories = historiesRes?.data || [];
    const recentLotteryRounds = recentRoundsRes?.data || [];

    const allHistoriesCombined = [...pastHistories];
    const existingHistoryRoundIds = new Set(allHistoriesCombined.map(h => String(h.round_id)).filter(Boolean));

    // 8.3 Supplement any unsummarized rounds with 1 SINGLE batch query instead of 15 queries!
    if (recentLotteryRounds.length > 0) {
      const missingRounds = recentLotteryRounds.filter(ar => !existingHistoryRoundIds.has(String(ar.id)));
      if (missingRounds.length > 0) {
        const missingRoundIds = missingRounds.map(r => r.id);
        const { data: missingSubs } = await fetchAllRows(
          (from, to) => supabase
            .from('submissions')
            .select('round_id, amount, commission_amount, prize_amount, is_winner')
            .in('round_id', missingRoundIds)
            .eq('user_id', memberProfile.id)
            .eq('is_deleted', false)
            .order('created_at', { ascending: false })
            .range(from, to)
        );

        if (missingSubs && missingSubs.length > 0) {
          const subsByRound: Record<string, { totAmt: number; totComm: number; totWin: number }> = {};
          for (const s of missingSubs) {
            const rId = String(s.round_id);
            if (!subsByRound[rId]) subsByRound[rId] = { totAmt: 0, totComm: 0, totWin: 0 };
            subsByRound[rId].totAmt += Number(s.amount) || 0;
            subsByRound[rId].totComm += Number(s.commission_amount) || 0;
            if (s.is_winner) subsByRound[rId].totWin += Number(s.prize_amount) || 0;
          }

          for (const ar of missingRounds) {
            const rId = String(ar.id);
            const aggregated = subsByRound[rId];
            if (aggregated && (aggregated.totAmt > 0 || aggregated.totWin > 0)) {
              allHistoriesCombined.push({
                round_id: rId,
                user_id: memberProfile.id,
                round_date: getRoundCloseDate(ar),
                lottery_type: ar.lottery_type,
                total_amount: aggregated.totAmt,
                total_commission: aggregated.totComm,
                total_winnings: aggregated.totWin
              });
              existingHistoryRoundIds.add(rId);
            }
          }
        }
      }
    }

    const tolAmt = Number(dealerProfile.slip_tolerance_amount) || 0;
    const tolMode = dealerProfile.slip_tolerance_mode || 'forgive_difference';

    let activeMode = settlementMode;
    let autoMatchedMode: 'immediate' | 'cross_round' | 'cross_round_all' | null = null;

    // RULE 1: An announced round must be actually announced (status === 'announced' or is_result_announced === true)
    // Unannounced rounds (status === 'closed' or status === 'open') are NOT the current round for settlement!
    const latestAnnouncedRound = recentLotteryRounds?.find(r => r.status === 'announced' || r.is_result_announced === true);
    const crossDebtRes = latestAnnouncedRound ? calculateCrossRoundModeDebt({
      userId: memberProfile.id,
      latestAnnouncedRound,
      userHistories: allHistoriesCombined,
      payments: allPayments || [],
      targetLotteryType: groupLink.lottery_type
    }) : null;

    // RULE 2: If member has NO overdue past rounds (pastDebtsTotal === 0), it is strictly "งวดต่องวด" (immediate mode),
    // because there are no past debts to cross-settle against.
    if (crossDebtRes && crossDebtRes.pastDebtsTotal === 0) {
      activeMode = 'immediate';
      autoMatchedMode = 'immediate';
    } else if (settlementMode === 'auto') {
      const autoRes = evaluateAutoSettlementCandidate({
        slipAmount,
        toleranceAmount: tolAmt,
        currentRoundDebt: crossDebtRes?.currentRoundDebt || 0,
        netPastDebt: crossDebtRes?.expectedAmount || 0,
        totalDebtWithCurrent: crossDebtRes?.totalDebtWithCurrent || 0,
        pastDebtsTotal: crossDebtRes?.pastDebtsTotal || 0
      });

      if (autoRes.matched && autoRes.mode) {
        autoMatchedMode = autoRes.mode;
        activeMode = (autoRes.mode === 'immediate') ? 'immediate' : 'cross_round';
      } else {
        const maxDebt = Math.max(
          autoRes.candidateImmediate || 0,
          autoRes.candidateCrossRound || 0,
          autoRes.candidateCrossRoundAll || 0
        );
        if (maxDebt <= 0) {
          if (memberProfile.id === dealerId) {
            return `[SLIP] Dealer posted slip with no debt, silent ignore`;
          }
          await sendLineReply(replyToken, formatSlipSettlementLineMessage({
            status: 'no_debt',
            memberName,
            memberCode,
            lotteryTypeName,
            roundDateText: getRoundCloseDate(latestAnnouncedRound) || todayStr,
            settlementMode: 'auto'
          }), groupId);
          return;
        }

        const totalAllDebts = Math.max(0, (crossDebtRes?.currentRoundDebt || 0) + (crossDebtRes?.pastDebtsTotal || 0) - (crossDebtRes?.pastCreditsTotal || 0) - (crossDebtRes?.latestRoundPrize || 0));

        const mismatchMsg = formatSlipSettlementLineMessage({
          status: 'amount_mismatch',
          memberName,
          memberCode,
          lotteryTypeName,
          settlementMode: 'auto',
          roundDateText: getRoundCloseDate(latestAnnouncedRound) || todayStr,
          currentRoundDateText: getRoundCloseDate(latestAnnouncedRound) || todayStr,
          currentRoundDebt: crossDebtRes?.currentRoundDebt || 0,
          pastDebts: crossDebtRes?.pastDebts || [],
          pastCredits: crossDebtRes?.pastCredits || [],
          pastCreditsTotal: crossDebtRes?.pastCreditsTotal || 0,
          currentRoundPrize: crossDebtRes?.latestRoundPrize || 0,
          totalAllDebts,
          expectedAmount: autoRes.candidateCrossRound || autoRes.candidateImmediate || autoRes.candidateCrossRoundAll,
          slipAmount,
          toleranceAmount: tolAmt
        });
        await sendLineReply(replyToken, mismatchMsg, groupId);
        return;
      }
    }

    if (activeMode === 'immediate') {
      // --- MODE 1: IMMEDIATE SETTLEMENT (งวดต่องวด) ---
      let latestRound = latestAnnouncedRound || recentLotteryRounds?.find(r => r.status === 'announced' || r.is_result_announced === true);
      if (!latestRound) {
        const { data: anyRounds } = await supabase
          .from('lottery_rounds')
          .select('id, lottery_type, lottery_name, round_date, close_time, status, is_result_announced')
          .eq('dealer_id', dealerId)
          .eq('lottery_type', groupLink.lottery_type)
          .is('dealer_deleted_at', null)
        .is('audit_locked_at', null)
          .or('status.eq.announced,is_result_announced.eq.true')
          .order('close_time', { ascending: false })
          .limit(1);
        latestRound = anyRounds?.[0];
      }

      if (!latestRound) {
        await sendLineReply(replyToken, formatSlipSettlementLineMessage({
          status: 'no_debt',
          memberName,
          memberCode,
          lotteryTypeName,
          settlementMode: 'immediate'
        }), groupId);
        return;
      }

      // Check if latestRound has raw submissions if not in existingHistoryRoundIds
      if (!existingHistoryRoundIds.has(String(latestRound.id))) {
        const { data: subData } = await fetchAllRows(
          (from, to) => supabase
            .from('submissions')
            .select('amount, commission_amount, prize_amount, is_winner')
            .eq('round_id', latestRound.id)
            .eq('user_id', memberProfile.id)
            .eq('is_deleted', false)
            .order('created_at', { ascending: false })
            .range(from, to)
        );

        if (subData && subData.length > 0) {
          let totAmt = 0;
          let totComm = 0;
          let totWin = 0;
          for (const s of subData) {
            totAmt += Number(s.amount) || 0;
            totComm += Number(s.commission_amount) || 0;
            if (s.is_winner) totWin += Number(s.prize_amount) || 0;
          }
          allHistoriesCombined.push({
            round_id: String(latestRound.id),
            user_id: memberProfile.id,
            round_date: getRoundCloseDate(latestRound),
            lottery_type: latestRound.lottery_type,
            total_amount: totAmt,
            total_commission: totComm,
            total_winnings: totWin
          });
          existingHistoryRoundIds.add(String(latestRound.id));
        }
      }

      const immediateRes = calculateImmediateModeDebt({
        userId: memberProfile.id,
        latestRound,
        userHistories: allHistoriesCombined,
        payments: allPayments || [],
        targetLotteryType: groupLink.lottery_type
      });

      const {
        currentRoundDebt,
        pastDebtsTotal,
        pastCreditsTotal,
        totalExpectedAmount,
        debtsToPay,
        pastCredits
      } = immediateRes;

      const currentRoundDate = getRoundCloseDate(latestRound) || todayStr;

      if (totalExpectedAmount <= 0) {
        if (memberProfile.id === dealerId) {
          return `[SLIP] Dealer posted slip with no debt, silent ignore`;
        }
        await sendLineReply(replyToken, formatSlipSettlementLineMessage({
          status: 'no_debt',
          memberName,
          memberCode,
          lotteryTypeName,
          roundDateText: currentRoundDate,
          settlementMode: 'immediate'
        }), groupId);
        return;
      }

      const tolRes = validateSlipTolerance({
        slipAmount,
        expectedAmount: totalExpectedAmount,
        toleranceAmount: Number(dealerProfile.slip_tolerance_amount) || 0,
        toleranceMode: dealerProfile.slip_tolerance_mode || 'forgive_difference'
      });

      if (!tolRes.isValid) {
        const mismatchMsg = formatSlipSettlementLineMessage({
          status: 'amount_mismatch',
          memberName,
          memberCode,
          lotteryTypeName,
          settlementMode: 'immediate',
          roundDateText: currentRoundDate,
          currentRoundDebt,
          pastDebtTotal: pastDebtsTotal,
          pastCreditsTotal,
          expectedAmount: totalExpectedAmount,
          slipAmount,
          toleranceAmount: Number(dealerProfile.slip_tolerance_amount) || 0
        });
        await sendLineReply(replyToken, mismatchMsg, groupId);
        return;
      }

      const allocResult = allocateImmediateSettlement({
        debtsToPay,
        pastCredits,
        slipAmount: tolRes.recordedAmount,
        dealerId,
        memberUserId: memberProfile.id,
        latestRound,
        paidAt: todayStr,
        transRef,
        adjustmentNote: tolRes.adjustmentNote,
        slipData,
        dealerAccounts
      });

      const immDestNote = getSlipDestinationAccountNote(slipData?.receiver, dealerAccounts);
      const receiverText = immDestNote
        ? immDestNote.replace(/^โอนไป\s*/, '')
        : (slipData.receiver?.displayName || '');

      const successMsg = formatSlipSettlementLineMessage({
        status: 'success',
        memberName,
        memberCode,
        lotteryTypeName,
        settlementMode: 'immediate',
        roundDateText: currentRoundDate,
        currentRoundDebt,
        pastDebtTotal: pastDebtsTotal,
        pastCreditsTotal,
        expectedAmount: totalExpectedAmount,
        slipAmount,
        toleranceAmount: Number(dealerProfile.slip_tolerance_amount) || 0,
        bankAccountText: receiverText,
        adjustmentNote: tolRes.adjustmentNote
      });

      // FAST CONCURRENT REPLY & DB WRITE
      const replyPromise = sendLineReply(replyToken, successMsg, groupId);
      const dbPromise = (async () => {
        let firstPaymentId: string | null = null;
        if (allocResult.payments.length > 0) {
          const { data: insP, error: insErr } = await supabase
            .from('member_round_payments')
            .insert(allocResult.payments)
            .select('id');
          if (insP && insP.length > 0) firstPaymentId = insP[0].id;
          if (insErr) console.error('[SLIP BOT] Error inserting immediate payments:', insErr);
        }

        await supabase
          .from('used_slips')
          .insert({
            dealer_id: dealerId,
            member_id: memberProfile.id,
            payment_id: firstPaymentId,
            trans_ref: transRef,
            amount: slipAmount,
            used_at: new Date().toISOString(),
            slip_data: slipData
          });
      })();

      await Promise.all([replyPromise, dbPromise]);
      return `[SLIP SUCCESS] Immediate settlement recorded for ${memberName} (฿${slipAmount})`;

    } else {
      // --- MODE 2: CROSS ROUND SETTLEMENT (งวดชนงวด) ---
      const latestAnnouncedRound = recentLotteryRounds?.find(r => r.status === 'announced' || r.is_result_announced === true);

      if (!latestAnnouncedRound) {
        await sendLineReply(replyToken, formatSlipSettlementLineMessage({
          status: 'no_debt',
          memberName,
          memberCode,
          lotteryTypeName,
          settlementMode: 'cross_round'
        }), groupId);
        return;
      }

      const crossDebtRes = calculateCrossRoundModeDebt({
        userId: memberProfile.id,
        latestAnnouncedRound,
        userHistories: allHistoriesCombined,
        payments: allPayments || [],
        targetLotteryType: groupLink.lottery_type
      });

      const {
        latestRoundPrize,
        pastDebtsTotal,
        expectedAmount,
        pastDebts,
        currentRoundDebt,
        totalDebtWithCurrent
      } = crossDebtRes;

      const currentRoundDate = getRoundCloseDate(latestAnnouncedRound) || todayStr;

      let effectiveExpectedAmount = expectedAmount;
      const grossDebtAll = (currentRoundDebt > 0 && pastDebtsTotal > 0) ? Math.round(currentRoundDebt + pastDebtsTotal) : 0;

      if (autoMatchedMode === 'cross_round_all') {
        if (grossDebtAll > 0 && Math.abs(slipAmount - grossDebtAll) <= tolAmt) {
          effectiveExpectedAmount = grossDebtAll;
        } else {
          effectiveExpectedAmount = totalDebtWithCurrent;
        }
      } else if (grossDebtAll > 0 && Math.abs(slipAmount - grossDebtAll) <= tolAmt) {
        effectiveExpectedAmount = grossDebtAll;
      } else if (totalDebtWithCurrent > 0 && Math.abs(slipAmount - totalDebtWithCurrent) <= tolAmt) {
        effectiveExpectedAmount = totalDebtWithCurrent;
      } else if (expectedAmount > 0 && Math.abs(slipAmount - expectedAmount) <= tolAmt) {
        effectiveExpectedAmount = expectedAmount;
      } else if (currentRoundDebt > 0 && Math.abs(slipAmount - currentRoundDebt) <= tolAmt) {
        effectiveExpectedAmount = currentRoundDebt;
      }

      if (effectiveExpectedAmount <= 0) {
        if (memberProfile.id === dealerId) {
          return `[SLIP] Dealer posted slip with no debt, silent ignore`;
        }
        await sendLineReply(replyToken, formatSlipSettlementLineMessage({
          status: 'no_debt',
          memberName,
          memberCode,
          lotteryTypeName,
          roundDateText: currentRoundDate,
          settlementMode: autoMatchedMode || 'cross_round'
        }), groupId);
        return;
      }

      const tolRes = validateSlipTolerance({
        slipAmount,
        expectedAmount: effectiveExpectedAmount,
        toleranceAmount: tolAmt,
        toleranceMode: tolMode
      });

      if (!tolRes.isValid) {
        const totalAllDebts = Math.max(0, currentRoundDebt + pastDebtsTotal - (crossDebtRes?.pastCreditsTotal || 0) - latestRoundPrize);
        const mismatchMsg = formatSlipSettlementLineMessage({
          status: 'amount_mismatch',
          memberName,
          memberCode,
          lotteryTypeName,
          settlementMode: autoMatchedMode || settlementMode || 'cross_round',
          roundDateText: currentRoundDate,
          currentRoundDateText: currentRoundDate,
          currentRoundDebt,
          pastDebts,
          pastCredits: crossDebtRes?.pastCredits || [],
          pastCreditsTotal: crossDebtRes?.pastCreditsTotal || 0,
          totalAllDebts,
          expectedAmount: effectiveExpectedAmount,
          slipAmount,
          toleranceAmount: tolAmt,
          pastDebtTotal: pastDebtsTotal,
          currentRoundPrize: latestRoundPrize
        });
        await sendLineReply(replyToken, mismatchMsg, groupId);
        return;
      }

      const allocResult = allocateCrossRoundOffset({
        pastDebts,
        pastCredits: crossDebtRes?.pastCredits || [],
        currentRoundPrize: latestRoundPrize,
        slipAmount: tolRes.recordedAmount,
        dealerId,
        memberUserId: memberProfile.id,
        currentRound: latestAnnouncedRound,
        paidAt: todayStr,
        transRef,
        adjustmentNote: tolRes.adjustmentNote,
        slipData,
        dealerAccounts,
        currentRoundDebt
      });

      const crossDestNote = getSlipDestinationAccountNote(slipData?.receiver, dealerAccounts);
      const receiverText = crossDestNote
        ? crossDestNote.replace(/^โอนไป\s*/, '')
        : (slipData.receiver?.displayName || '');

      const successMsg = formatSlipSettlementLineMessage({
        status: 'success',
        memberName,
        memberCode,
        lotteryTypeName,
        settlementMode: autoMatchedMode || 'cross_round',
        roundDateText: currentRoundDate,
        expectedAmount: effectiveExpectedAmount,
        slipAmount,
        toleranceAmount: tolAmt,
        bankAccountText: receiverText,
        pastDebtTotal: pastDebtsTotal,
        pastCreditsTotal: crossDebtRes?.pastCreditsTotal || 0,
        currentRoundPrize: latestRoundPrize,
        currentRoundDebt,
        adjustmentNote: tolRes.adjustmentNote
      });

      // FAST CONCURRENT REPLY & DB WRITE
      const replyPromise = sendLineReply(replyToken, successMsg, groupId);
      const dbPromise = (async () => {
        let firstPaymentId: string | null = null;
        if (allocResult.payments.length > 0) {
          const { data: insP, error: insErr } = await supabase
            .from('member_round_payments')
            .insert(allocResult.payments)
            .select('id');
          if (insP && insP.length > 0) firstPaymentId = insP[0].id;
          if (insErr) console.error('[SLIP BOT] Error inserting cross-round payments:', insErr);
        }

        await supabase
          .from('used_slips')
          .insert({
            dealer_id: dealerId,
            member_id: memberProfile.id,
            payment_id: firstPaymentId,
            trans_ref: transRef,
            amount: slipAmount,
            used_at: new Date().toISOString(),
            slip_data: slipData
          });
      })();

      await Promise.all([replyPromise, dbPromise]);
      return `[SLIP SUCCESS] Cross-round settlement recorded for ${memberName} (฿${slipAmount}, ref: ${transRef})`;
    }
  } catch (err: any) {
    console.error('[SLIP BOT] Error in handleLineSlipMessage:', err);
    return `[SLIP ERROR] ${err?.message || String(err)}`;
  }
}

serve(async (req) => {
  // CORS Preflight
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  if (req.method !== 'POST') {
    return new Response('Method not allowed', { status: 405 })
  }

  try {
    const bodyText = await req.text()

    let isProcessingQueue = false
    let currentQueueId = ""
    let payloadToProcess: any = null
    let debugInfo = ""

    // Check if it is a JSON API call from our frontend
    let isApiCall = false
    let apiPayload: any = null
    try {
      apiPayload = JSON.parse(bodyText)
      if (apiPayload && apiPayload.action === 'refresh_group_names') {
        isApiCall = true
      }
    } catch (e) {
      // not JSON or not the action we want
    }

    if (apiPayload && apiPayload.action === 'ping') {
      return new Response(JSON.stringify({ status: 'pong' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 200
      })
    }

    if (apiPayload && (apiPayload.action === 'diagnose_line' || apiPayload.action === 'get_line_quota')) {
      try {
        const quotaRes = await fetch("https://api.line.me/v2/bot/message/quota", {
          headers: { "Authorization": `Bearer ${LINE_CHANNEL_ACCESS_TOKEN}` }
        });
        const quotaData = await quotaRes.json();

        const consumptionRes = await fetch("https://api.line.me/v2/bot/message/quota/consumption", {
          headers: { "Authorization": `Bearer ${LINE_CHANNEL_ACCESS_TOKEN}` }
        });
        const consumptionData = await consumptionRes.json();

        return new Response(JSON.stringify({
          success: true,
          hasToken: !!LINE_CHANNEL_ACCESS_TOKEN,
          quota: quotaData,
          consumption: consumptionData
        }), {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          status: 200
        });
      } catch (err: any) {
        return new Response(JSON.stringify({ success: false, error: err.message }), {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          status: 500
        });
      }
    }

    if (apiPayload && apiPayload.action === 'send_payment_notice') {
      const targetLineUserId = (apiPayload.line_user_id || '').trim();
      const messageText = (apiPayload.message_text || '').trim();

      if (!targetLineUserId) {
        return new Response(JSON.stringify({ success: false, error: 'Missing line_user_id' }), {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          status: 400
        });
      }

      if (!messageText) {
        return new Response(JSON.stringify({ success: false, error: 'Missing message_text' }), {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          status: 400
        });
      }

      if (!LINE_CHANNEL_ACCESS_TOKEN) {
        return new Response(JSON.stringify({ success: false, error: 'LINE_CHANNEL_ACCESS_TOKEN not configured' }), {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          status: 500
        });
      }

      try {
        const lineRes = await fetch("https://api.line.me/v2/bot/message/push", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${LINE_CHANNEL_ACCESS_TOKEN}`
          },
          body: JSON.stringify({
            to: targetLineUserId,
            messages: [{ type: "text", text: messageText }]
          })
        });

        if (!lineRes.ok) {
          const errText = await lineRes.text();
          console.error(`Failed to send LINE push: ${lineRes.status} - ${errText}`);
          let parsedError = errText;
          try {
            const jsonErr = JSON.parse(errText);
            if (jsonErr.message) {
              parsedError = jsonErr.message;
              if (jsonErr.details && jsonErr.details.length > 0 && jsonErr.details[0].message) {
                parsedError += ` (${jsonErr.details[0].message})`;
              }
            }
          } catch (_) {}
          return new Response(JSON.stringify({
            success: false,
            statusCode: lineRes.status,
            error: lineRes.status === 429 
              ? 'โควตา Push Message ประจำเดือนของ LINE Bot หมดแล้ว (429)'
              : `LINE API ปฏิเสธการส่ง (${lineRes.status}): ${parsedError}`
          }), {
            headers: { ...corsHeaders, 'Content-Type': 'application/json' },
            status: 200
          });
        }

        return new Response(JSON.stringify({ success: true }), {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          status: 200
        });
      } catch (pushErr: any) {
        console.error('Error sending payment notice push:', pushErr);
        return new Response(JSON.stringify({ success: false, error: pushErr.message || String(pushErr) }), {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          status: 200
        });
      }
    }

    if (apiPayload && apiPayload.action === 'dump_round_excess') {
      try {
        const roundId = apiPayload.round_id || '0c8ef6d1-e763-49d8-b15a-6160e847842e';

        const { data: roundData } = await supabase
          .from('lottery_rounds')
          .select('*')
          .eq('id', roundId)
          .single();

        const lineBotItems = await calculateRoundExcess(roundId);
        const lineBotTotal = lineBotItems.reduce((sum, item) => sum + item.amount, 0);

        const { data: subsData } = await fetchAllRows((from, to) =>
          supabase
            .from('submissions')
            .select('id, bet_type, numbers, amount, is_deleted')
            .eq('round_id', roundId)
            .eq('is_deleted', false)
            .range(from, to)
        );
        const submissions = subsData || [];

        const { data: typeLimits } = await supabase
          .from('type_limits')
          .select('bet_type, max_per_number')
          .eq('round_id', roundId);

        const typeLimitsMap: Record<string, number> = {};
        (typeLimits || []).forEach((tl: any) => {
          typeLimitsMap[tl.bet_type] = Number(tl.max_per_number);
        });

        const { data: numberLimitsData } = await supabase
          .from('number_limits')
          .select('*')
          .eq('round_id', roundId);

        const activeNumberLimits = (numberLimitsData || []).filter((nl: any) => nl.is_active === undefined || nl.is_active === true);

        const { data: transfersData } = await supabase
          .from('bet_transfers')
          .select('*')
          .eq('round_id', roundId);

        const activeTransfers = (transfersData || []);

        // Exact webAppItems logic from RoundAccordionItem.jsx
        const isSetBasedLottery = ['lao', 'hanoi'].includes(roundData.lottery_type);
        const setPrices = roundData?.set_prices || {};
        const setPrice = Number(setPrices['4_top'] || 120);

        const grouped: Record<string, any> = {};
        submissions.forEach((sub: any) => {
          let subNum = sub.numbers;
          if (sub.bet_type === '3_tod' || sub.bet_type === '4_tod') {
            subNum = subNum.split('').sort().join('');
          }
          const lookupBetType = getLimitLookupBetType(sub.bet_type);
          const key = `${lookupBetType}|${subNum}`;
          if (!grouped[key]) {
            grouped[key] = {
              bet_type: lookupBetType,
              numbers: subNum,
              total: 0,
              setCount: 0,
              submissions: []
            };
          }
          grouped[key].total += Number(sub.amount || 0);
          grouped[key].submissions.push(sub);
          if (isSetBasedLottery && (sub.bet_type === '4_set' || sub.bet_type === '4_top')) {
            grouped[key].setCount += Math.ceil(Number(sub.amount || 0) / setPrice);
          }
        });

        const webAppItems: any[] = [];
        Object.values(grouped).forEach((group: any) => {
          if (isSetBasedLottery && (group.bet_type === '4_set' || group.bet_type === '4_top')) return;

          const limitLookupBetType = getLimitLookupBetType(group.bet_type);

          const numberLimit = activeNumberLimits.find((nl: any) => {
            const nlBetType = getLimitLookupBetType(nl.bet_type);
            let nlNum = nl.numbers;
            if (nl.bet_type === '3_tod' || nl.bet_type === '4_tod') {
              nlNum = nlNum.split('').sort().join('');
            }
            if (nlBetType === limitLookupBetType && nlNum === group.numbers) return true;
            if (nl.include_reversed && nlBetType === limitLookupBetType && Array.isArray(nl.reversed_numbers) && nl.reversed_numbers.includes(group.numbers)) return true;
            return false;
          });

          const isRateDef = isRateLimitDefault(numberLimit);
          const numLimit = (numberLimit !== undefined && numberLimit !== null && !isRateDef) ? Number(numberLimit.max_amount) : undefined;
          const typeLimit = typeLimitsMap[limitLookupBetType];
          const limit = numLimit !== undefined ? numLimit : (typeLimit !== undefined ? typeLimit : 999999999);

          const transferredAmount = activeTransfers
            .filter((t: any) => {
              if (t.status === 'returned') return false;
              const tBetType = getLimitLookupBetType(t.bet_type);
              let tNum = t.numbers;
              if (t.bet_type === '3_tod' || t.bet_type === '4_tod') {
                tNum = tNum.split('').sort().join('');
              }
              return tBetType === limitLookupBetType && tNum === group.numbers;
            })
            .reduce((sum: number, t: any) => sum + Number(t.amount || 0), 0);

          const isSetBased = isSetBasedLottery && (group.bet_type === '4_set' || group.bet_type === '4_top');
          const transferredSets = isSetBased ? Math.floor(transferredAmount / setPrice) : 0;

          if (isSetBased) {
            const effectiveExcess = group.setCount - limit - transferredSets;
            if (effectiveExcess > 0) {
              webAppItems.push({
                bet_type: group.bet_type,
                numbers: group.numbers,
                limit,
                excess: effectiveExcess,
                amount: effectiveExcess * setPrice
              });
            }
          } else {
            const effectiveExcess = group.total - limit - transferredAmount;
            if (effectiveExcess > 0) {
              webAppItems.push({
                bet_type: group.bet_type,
                numbers: group.numbers,
                limit,
                total: group.total,
                transferredAmount,
                excess: effectiveExcess,
                amount: effectiveExcess
              });
            }
          }
        });

        const webAppTotal = webAppItems.reduce((sum, item) => sum + item.amount, 0);

        // Also check if there are raw submissions grouped by sub.bet_type without lookupBetType mapping
        const rawGrouped: Record<string, number> = {};
        submissions.forEach((s: any) => {
          let num = s.numbers;
          if (s.bet_type === '3_tod' || s.bet_type === '4_tod') num = num.split('').sort().join('');
          const k = `${s.bet_type}|${num}`;
          rawGrouped[k] = (rawGrouped[k] || 0) + Number(s.amount || 0);
        });

        return new Response(JSON.stringify({
          roundId,
          roundName: roundData.lottery_name,
          submissionsCount: submissions.length,
          lineBotTotal,
          lineBotCount: lineBotItems.length,
          lineBotItems,
          webAppTotal,
          webAppCount: webAppItems.length,
          webAppItems,
          typeLimitsMap,
          activeNumberLimits,
          activeTransfers
        }), {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          status: 200
        });
      } catch (err: any) {
        return new Response(JSON.stringify({ error: err.stack || err.message }), {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          status: 500
        });
      }
    }



    // ─── BACKGROUND QUEUE PROCESSOR: process_queue ───
    if (apiPayload && apiPayload.action === 'process_queue') {
      const { data: secretRow } = await supabase
        .from('app_settings')
        .select('value')
        .eq('key', 'line_bot_cron_secret')
        .maybeSingle()

      const expectedSecret = secretRow?.value || ''
      if (!expectedSecret || apiPayload.secret !== expectedSecret) {
        return new Response(JSON.stringify({ error: 'Unauthorized' }), {
          status: 401,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        })
      }

      const queueId = apiPayload.queue_id
      if (!queueId) {
        return new Response(JSON.stringify({ error: 'Missing queue_id' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        })
      }

      try {
        const { data: queueItem, error: fetchErr } = await supabase
          .from('line_webhook_queue')
          .select('*')
          .eq('id', queueId)
          .single()

        if (fetchErr || !queueItem) {
          throw new Error(`Queue item ${queueId} not found: ${fetchErr?.message || 'unknown error'}`)
        }

        if (queueItem.status !== 'pending') {
          return new Response(JSON.stringify({ success: true, message: `Queue item already processed` }), {
            status: 200,
            headers: { ...corsHeaders, 'Content-Type': 'application/json' }
          })
        }

        await supabase
          .from('line_webhook_queue')
          .update({ status: 'processing', processed_at: new Date().toISOString() })
          .eq('id', queueId)

        payloadToProcess = queueItem.payload
        isProcessingQueue = true
        currentQueueId = queueId
      } catch (err: any) {
        console.error('Error starting queue processing:', err)
        return new Response(JSON.stringify({ error: err.message }), {
          status: 500,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        })
      }
    }

    // ─── CRON CALLBACK: scheduled layoff (periodic, round stays open) ───
    // Triggered by pg_cron worker (process_due_scheduled_layoffs) via pg_net.
    // Runs layoff at configured times WITHOUT closing the round.
    if (apiPayload && apiPayload.action === 'auto_scheduled_layoff') {
      const { data: secretRow } = await supabase
        .from('app_settings')
        .select('value')
        .eq('key', 'line_bot_cron_secret')
        .maybeSingle()

      const expectedSecret = secretRow?.value || ''
      if (!expectedSecret || apiPayload.secret !== expectedSecret) {
        return new Response(JSON.stringify({ error: 'Unauthorized' }), {
          status: 401,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        })
      }

      const roundId = apiPayload.round_id
      const scheduleTime = apiPayload.schedule_time || '??:??'
      if (!roundId) {
        return new Response(JSON.stringify({ error: 'Missing round_id' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        })
      }

      try {
        const { data: round } = await supabase
          .from('lottery_rounds')
          .select('*')
          .eq('id', roundId)
          .eq('status', 'open')
          .maybeSingle()

        if (!round) {
          return new Response(JSON.stringify({ success: false, error: 'Round not found or not open' }), {
            status: 404,
            headers: { ...corsHeaders, 'Content-Type': 'application/json' }
          })
        }

        let job: any = null
        if (round.created_by_job_id) {
          const { data: jobData } = await supabase
            .from('dealer_automation_jobs')
            .select('*')
            .eq('id', round.created_by_job_id)
            .maybeSingle()
          job = jobData
        }

        if (!job || !job.is_active || !job.layoff_enabled) {
          return new Response(JSON.stringify({ success: true, message: 'Job is inactive or layoff not enabled' }), {
            status: 200,
            headers: { ...corsHeaders, 'Content-Type': 'application/json' }
          })
        }

        const layoffMethod = job.layoff_method || 'limits'
        const keepAmount = Number(job.layoff_keep_amount || 0)

        // Fetch submissions
        const { data: submissions, error: subErr } = await fetchAllRows(
          (from: number, to: number) => supabase
            .from('submissions')
            .select('id, bet_type, numbers, amount, user_id')
            .eq('round_id', round.id)
            .eq('is_deleted', false)
            .range(from, to)
        );

        // Fetch existing transfers
        const { data: transfers } = await fetchAllRows(
          (from: number, to: number) => supabase
            .from('bet_transfers')
            .select('bet_type, numbers, amount')
            .eq('round_id', round.id)
            .range(from, to)
        );

        let layoffPerformed = false

        if (!subErr && submissions && submissions.length > 0) {
          const uniqueUserIds = [...new Set(submissions.map((s: any) => s.user_id).filter(Boolean))];
          const userSettingsMap: Record<string, any> = {};
          if (uniqueUserIds.length > 0) {
            const { data: allUserSettings } = await supabase
              .from('user_settings')
              .select('user_id, lottery_settings')
              .eq('dealer_id', round.dealer_id)
              .in('user_id', uniqueUserIds);

            for (const us of (allUserSettings || [])) {
              userSettingsMap[us.user_id] = us.lottery_settings;
            }
          }

          const setPrice = round.set_prices?.['4_top'] || 120;
          let recommendations: any[] = [];

          if (layoffMethod === 'ai') {
            try {
              const response = await fetch(`${SUPABASE_URL}/functions/v1/ai-analyze-transfers`, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'Authorization': `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
                  'apikey': SUPABASE_SERVICE_ROLE_KEY
                },
                body: JSON.stringify({
                  round_id: round.id,
                  budget: keepAmount,
                  dealer_id: round.dealer_id,
                  lottery_type: round.lottery_type,
                  currency_symbol: round.currency_symbol || '฿'
                })
              });

              if (response.ok) {
                const data = await response.json();
                if (data?.success) {
                  recommendations = data.data?.recommendations || [];
                }
              }
            } catch (aiErr) {
              console.error("Scheduled layoff: AI calculation failed, falling back:", aiErr);
            }
          }

          // 'limits' method
          if (recommendations.length === 0 && layoffMethod === 'limits') {
            const excessItems = await calculateRoundExcess(round.id);
            recommendations = excessItems.map(item => ({
              bet_type: item.bet_type,
              numbers: item.numbers,
              transfer_amount: item.amount
            }));
          }

          // Fallback for formula OR if AI failed
          if (recommendations.length === 0 && (layoffMethod === 'formula' || layoffMethod === 'ai')) {
            const betItems = buildBetItems(submissions, transfers || [], userSettingsMap, round.lottery_type, setPrice);
            const scenarios = calculateScenarios(betItems, round.lottery_type, setPrice);
            recommendations = greedyRecommendations(scenarios, betItems, keepAmount, setPrice, round.lottery_type);
          }

          if (recommendations && recommendations.length > 0) {
            const excessItems = recommendations.map(rec => ({
              bet_type: rec.bet_type,
              numbers: rec.numbers,
              amount: rec.transfer_amount
            }));

            const layoffResult = await performLayoff(round.dealer_id, round.id, round.lottery_type, excessItems);

            let layoffMessageText: string;
            if (layoffResult.success) {
              layoffMessageText = await generateLayoffNumbersSummary(round.id, round.lottery_type, scheduleTime);
              layoffPerformed = true
            } else {
              layoffMessageText = `⚠️ [Auto-Layoff รอบ ${scheduleTime}] ระบบตรวจพบเลขที่ต้องตีออก แต่เกิดข้อผิดพลาด:\n❌ ${layoffResult.message}`;
            }

            // Route notification to configured LINE group
            let layoffGroups: any[] = [];
            if (job.layoff_notify_group_enabled && job.layoff_notify_group_id) {
              const targetGid = await resolveTargetLineGroupId(job.layoff_notify_group_id);
              if (targetGid) {
                layoffGroups.push({ line_group_id: targetGid });
              } else {
                console.error(`[auto_scheduled_layoff] Could not resolve line_group_id for layoff_notify_group_id: ${job.layoff_notify_group_id}`);
              }
            } else {
              // Legacy fallback
              const { data: fbGroups } = await supabase
                .from('line_groups')
                .select('line_group_id')
                .eq('dealer_id', round.dealer_id)
                .eq('notify_layoff_bets', true);
              if (fbGroups) layoffGroups = fbGroups;
            }

            if (layoffGroups && layoffGroups.length > 0) {
              for (const lg of layoffGroups) {
                if (lg.line_group_id) {
                  try {
                    await sendLinePush(lg.line_group_id, layoffMessageText);
                  } catch (pushErr) {
                    console.error("Failed to send scheduled layoff push:", pushErr);
                  }
                }
              }
            }
          }
        }

        // Update last_layoff_at to track this scheduled layoff execution
        await supabase
          .from('lottery_rounds')
          .update({ last_layoff_at: new Date().toISOString() })
          .eq('id', roundId)

        return new Response(JSON.stringify({
          success: true,
          round_id: roundId,
          schedule_time: scheduleTime,
          layoff_performed: layoffPerformed
        }), {
          status: 200,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        })
      } catch (err: any) {
        console.error('Error in auto_scheduled_layoff:', err)
        return new Response(JSON.stringify({ error: err.message }), {
          status: 500,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        })
      }
    }

    // ─── CRON CALLBACK: auto-close round + notify groups ───
    // Triggered by the pg_cron worker (process_due_round_closures) via pg_net.
    // Authorized by a shared secret stored in app_settings (no JWT needed).
    if (apiPayload && apiPayload.action === 'auto_close_notify') {
      const { data: secretRow } = await supabase
        .from('app_settings')
        .select('value')
        .eq('key', 'line_bot_cron_secret')
        .maybeSingle()

      const expectedSecret = secretRow?.value || ''
      if (!expectedSecret || apiPayload.secret !== expectedSecret) {
        return new Response(JSON.stringify({ error: 'Unauthorized' }), {
          status: 401,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        })
      }

      const roundId = apiPayload.round_id
      if (!roundId) {
        return new Response(JSON.stringify({ error: 'Missing round_id' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        })
      }

      const { data: round } = await supabase
        .from('lottery_rounds')
        .select('*')
        .eq('id', roundId)
        .maybeSingle()

      if (!round) {
        return new Response(JSON.stringify({ error: 'Round not found' }), {
          status: 404,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        })
      }

      let job: any = null;
      let isJobActive = true;
      if (round.created_by_job_id) {
        const { data: jobData } = await supabase
          .from('dealer_automation_jobs')
          .select('*')
          .eq('id', round.created_by_job_id)
          .maybeSingle();
        job = jobData;
        if (job && !job.is_active) {
          isJobActive = false;
        }
      }

      // Fallback: search for automation job for this dealer & lottery_type if not linked by ID
      if (!job) {
        const { data: fallbackJob } = await supabase
          .from('dealer_automation_jobs')
          .select('*')
          .eq('dealer_id', round.dealer_id)
          .eq('lottery_type', round.lottery_type)
          .order('updated_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (fallbackJob) {
          job = fallbackJob;
          if (job && !job.is_active) {
            isJobActive = false;
          }
        }
      }

      // Check if notifications or automation is enabled for this round
      const isAutomationActive = job ? job.is_active : (round.notify_close_to_groups !== false);
      if (!isAutomationActive) {
        console.log(`[auto_close_notify] Automation disabled for round ${roundId} (job active status is false).`);
        return new Response(JSON.stringify({ success: true, round_id: roundId, message: 'Automation and notifications disabled (job is inactive or settings are off)' }), {
          status: 200,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        })
      }

      const { data: groups } = await supabase
        .from('line_groups')
        .select('line_group_id')
        .eq('dealer_id', round.dealer_id)
        .eq('lottery_type', round.lottery_type)
        .eq('is_active', true)

      let groupsToNotify: any[] = [];
      let sent = 0

      if (round.notify_close_to_groups && groups && groups.length > 0) {
        // Fetch all active submissions for this round to see which users bet
        let submissions = [];
        try {
          submissions = await fetchAllSubmissions(roundId);
        } catch (err) {
          console.error("Failed to fetch all submissions in sendResultAnnouncementNotification:", err);
        }

        const activeUserIds = [...new Set((submissions || []).map((s: any) => s.user_id).filter(Boolean))];
        const groupIds = groups.map((g: any) => g.line_group_id).filter(Boolean);

        if (activeUserIds.length > 0 && groupIds.length > 0) {
          // Query line_group_members to find which of the dealer's groups contain these active users
          const { data: activeMembers } = await supabase
            .from('line_group_members')
            .select('line_group_id')
            .in('line_group_id', groupIds)
            .in('user_id', activeUserIds);

          const activeGroupIds = new Set((activeMembers || []).map((m: any) => m.line_group_id));
          groupsToNotify = groups.filter((g: any) => activeGroupIds.has(g.line_group_id));
        }

        const closeFlexMessage = buildCloseFlexMessage(round)
        for (const g of groupsToNotify) {
          try {
            await sendLinePush(g.line_group_id, closeFlexMessage)
            sent++
          } catch (e) {
            console.error(`auto_close_notify: failed pushing to group ${g.line_group_id}:`, e)
          }
        }
      }

      // --- AUTO LAYOFF & REPORTING SYSTEM ---
      try {

        const { data: template } = await supabase
          .from('dealer_lottery_templates')
          .select('*')
          .eq('dealer_id', round.dealer_id)
          .eq('lottery_type', round.lottery_type)
          .maybeSingle()

        // 1. Determine layoff settings (use job if exists, otherwise fallback to template)
        const layoffEnabled = job ? job.layoff_enabled : (template?.auto_layoff_enabled || false);
        const layoffMethod = job ? job.layoff_method : (template?.auto_layoff_method || 'limits');
        const keepAmount = job ? Number(job.layoff_keep_amount || 0) : (template?.auto_layoff_keep_amount || 0);

        // If job has scheduled layoff times and layoff_auto_close is explicitly false, skip close-time layoff
        const hasScheduledLayoffs = job && Array.isArray(job.layoff_schedules) && job.layoff_schedules.length > 0;
        const skipCloseLayoff = hasScheduledLayoffs && job.layoff_auto_close === false;

        if (layoffEnabled && !skipCloseLayoff) {
          const { data: submissions, error: subErr } = await fetchAllRows(
            (from, to) => supabase
              .from('submissions')
              .select('id, bet_type, numbers, amount, user_id')
              .eq('round_id', round.id)
              .eq('is_deleted', false)
              .range(from, to)
          );

          const { data: transfers, error: trErr } = await fetchAllRows(
            (from, to) => supabase
              .from('bet_transfers')
              .select('bet_type, numbers, amount')
              .eq('round_id', round.id)
              .range(from, to)
          );

          if (!subErr && submissions && submissions.length > 0) {
            const uniqueUserIds = [...new Set(submissions.map((s: any) => s.user_id).filter(Boolean))];
            const userSettingsMap: Record<string, any> = {};
            if (uniqueUserIds.length > 0) {
              const { data: allUserSettings } = await supabase
                .from('user_settings')
                .select('user_id, lottery_settings')
                .eq('dealer_id', round.dealer_id)
                .in('user_id', uniqueUserIds);

              for (const us of (allUserSettings || [])) {
                userSettingsMap[us.user_id] = us.lottery_settings;
              }
            }

            const setPrice = round.set_prices?.['4_top'] || 120;
            let recommendations: any[] = [];

            if (layoffMethod === 'ai') {
              try {
                const response = await fetch(`${SUPABASE_URL}/functions/v1/ai-analyze-transfers`, {
                  method: 'POST',
                  headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
                    'apikey': SUPABASE_SERVICE_ROLE_KEY
                  },
                  body: JSON.stringify({
                    round_id: round.id,
                    budget: keepAmount,
                    dealer_id: round.dealer_id,
                    lottery_type: round.lottery_type,
                    currency_symbol: round.currency_symbol || '฿'
                  })
                });

                if (response.ok) {
                  const data = await response.json();
                  if (data?.success) {
                    recommendations = data.data?.recommendations || [];
                  }
                }
              } catch (aiErr) {
                console.error("AI Layoff calculation failed, falling back to formula:", aiErr);
              }
            }

            // 'limits' method: transfer out exactly the amount exceeding each number's configured limit
            if (recommendations.length === 0 && layoffMethod === 'limits') {
              const excessItems = await calculateRoundExcess(round.id);
              recommendations = excessItems.map(item => ({
                bet_type: item.bet_type,
                numbers: item.numbers,
                transfer_amount: item.amount
              }));
            }

            // Fallback for formula OR if AI calculation failed
            if (recommendations.length === 0 && (layoffMethod === 'formula' || layoffMethod === 'ai')) {
              const betItems = buildBetItems(submissions, transfers || [], userSettingsMap, round.lottery_type, setPrice);
              const scenarios = calculateScenarios(betItems, round.lottery_type, setPrice);
              recommendations = greedyRecommendations(scenarios, betItems, keepAmount, setPrice, round.lottery_type);
            }

            if (recommendations && recommendations.length > 0) {
              const excessItems = recommendations.map(rec => ({
                bet_type: rec.bet_type,
                numbers: rec.numbers,
                amount: rec.transfer_amount
              }));

              const layoffResult = await performLayoff(round.dealer_id, round.id, round.lottery_type, excessItems);

              let layoffMessageText: string;
              if (layoffResult.success) {
                layoffMessageText = await generateLayoffNumbersSummary(round.id, round.lottery_type, "ปิดรับ");
              } else {
                layoffMessageText = `⚠️ [Auto-Layoff] ระบบตรวจพบเลขที่ต้องตีออก แต่เกิดข้อผิดพลาด:\n❌ ${layoffResult.message}`;
              }

              // Route layoff notification
              let layoffGroups: any[] = [];
              if (job && job.layoff_notify_group_enabled && job.layoff_notify_group_id) {
                const targetGid = await resolveTargetLineGroupId(job.layoff_notify_group_id);
                if (targetGid) {
                  layoffGroups.push({ line_group_id: targetGid });
                } else {
                  console.error(`[auto_close_notify] Could not resolve line_group_id for layoff_notify_group_id: ${job.layoff_notify_group_id}`);
                }
              } else {
                // Legacy fallback: push to all groups with notify_layoff_bets = true
                const { data: fbGroups } = await supabase
                  .from('line_groups')
                  .select('line_group_id')
                  .eq('dealer_id', round.dealer_id)
                  .eq('notify_layoff_bets', true);
                if (fbGroups) layoffGroups = fbGroups;
              }

              if (layoffGroups && layoffGroups.length > 0) {
                for (const lg of layoffGroups) {
                  if (lg.line_group_id) {
                    try {
                      await sendLinePush(lg.line_group_id, layoffMessageText);
                    } catch (pushErr) {
                      console.error("Failed to send layoff push:", pushErr);
                    }
                  }
                }
              }
            }
          }
        }

        // 2. Custom Number Reports (only for job automation)
        if (job && job.notify_bets_enabled && job.notify_bets_group_id) {
          console.log(`[auto_close_notify] Custom reports enabled for job ${job.id}. Group ID=${job.notify_bets_group_id}, types=${JSON.stringify(job.notify_bets_types)}`);
          
          const targetLineGroupId = await resolveTargetLineGroupId(job.notify_bets_group_id);

          if (targetLineGroupId) {
            const reportTypes = Array.isArray(job.notify_bets_types) ? job.notify_bets_types : [];
            for (const type of reportTypes) {
              try {
                if (type === 'total') {
                  const textMsg = await generateTotalNumbersSummary(round.id, round.lottery_type);
                  if (textMsg) {
                    const msgs = splitTextByLimit(textMsg);
                    for (const m of msgs) await sendLinePush(targetLineGroupId, m, round.dealer_id);
                  }
                } else if (type === 'remaining') {
                  const textMsg = await generateRemainingNumbersSummary(round.id, round.lottery_type);
                  if (textMsg) {
                    const msgs = splitTextByLimit(textMsg);
                    for (const m of msgs) await sendLinePush(targetLineGroupId, m, round.dealer_id);
                  }
                } else if (type === 'layoff') {
                  const textMsg = await generateLayoffNumbersSummary(round.id, round.lottery_type);
                  if (textMsg) {
                    const msgs = splitTextByLimit(textMsg);
                    for (const m of msgs) await sendLinePush(targetLineGroupId, m, round.dealer_id);
                  }
                } else if (type === 'individual') {
                  const res = await generateIndividualSubmissionsSummaryFlex(round.id, round.lottery_type);
                  if (res?.flexMessage) {
                    await sendLinePush(targetLineGroupId, res.flexMessage, round.dealer_id);
                  }
                }
              } catch (pushErr) {
                console.error(`Failed to send ${type} report to group ${targetLineGroupId}:`, pushErr);
              }
            }
          } else {
            console.error(`[auto_close_notify] Could not resolve line_group_id for notify_bets_group_id: ${job.notify_bets_group_id}`);
          }
        }

        // 3. Fallback/Standard Round Closing Summary Report (always calculated & routed)
        const { data: finalSubmissions } = await fetchAllRows(
          (from, to) => supabase
            .from('submissions')
            .select('amount, user_id, commission_amount')
            .eq('round_id', round.id)
            .eq('is_deleted', false)
            .range(from, to)
        );
        const { data: finalTransfers } = await fetchAllRows(
          (from, to) => supabase
            .from('bet_transfers')
            .select('amount, target_dealer_name, bet_type, status')
            .eq('round_id', round.id)
            .range(from, to)
        );

        const totalBetsAmt = (finalSubmissions || []).reduce((sum, s) => sum + Number(s.amount || 0), 0);
        const activeTransfers = (finalTransfers || []).filter((t: any) => t.status !== 'returned');
        const totalLayoffAmt = activeTransfers.reduce((sum, t) => sum + Number(t.amount || 0), 0);
        const keepAmountVal = totalBetsAmt - totalLayoffAmt;

        // Per-user breakdown
        const userMap = new Map<string, { totalBet: number; totalComm: number }>();
        (finalSubmissions || []).forEach((s: any) => {
          const uid = s.user_id;
          if (!uid) return;
          if (!userMap.has(uid)) userMap.set(uid, { totalBet: 0, totalComm: 0 });
          const u = userMap.get(uid)!;
          u.totalBet += Number(s.amount || 0);
          u.totalComm += Number(s.commission_amount || 0);
        });

        const uniqueUserIds = [...userMap.keys()];
        let profilesMap: Record<string, string> = {};
        if (uniqueUserIds.length > 0) {
          const { data: profiles } = await supabase
            .from('profiles')
            .select('id, full_name')
            .in('id', uniqueUserIds);
          (profiles || []).forEach((p: any) => {
            profilesMap[p.id] = p.full_name || 'ไม่ระบุชื่อ';
          });
        }

        // Per-dealer layoff breakdown
        const dealerMap = new Map<string, { totalBet: number; totalComm: number }>();
        activeTransfers.forEach((t: any) => {
          const dealerName = t.target_dealer_name || 'ไม่ระบุชื่อ';
          if (!dealerMap.has(dealerName)) dealerMap.set(dealerName, { totalBet: 0, totalComm: 0 });
          const d = dealerMap.get(dealerName)!;
          const amt = Number(t.amount || 0);
          d.totalBet += amt;
          // Calculate commission based on bet_type defaults
          let commRate = 15;
          const DEFAULT_COMM: Record<string, number> = {
            'run_top': 10, 'run_bottom': 10, 'pak_top': 15, 'pak_bottom': 15,
            '2_top': 15, '2_bottom': 15, '2_front': 15, '2_spread': 15,
            '3_top': 30, '3_tod': 15, '3_bottom': 15
          };
          const LAO_DEFAULTS: Record<string, number> = {
            'run_top': 10, 'run_bottom': 10, 'pak_top': 15, 'pak_bottom': 15,
            '2_top': 20, '2_bottom': 20, '3_top': 20, '3_tod': 20, '3_bottom': 20
          };
          if (round.lottery_type === 'lao' || round.lottery_type === 'hanoi') {
            commRate = LAO_DEFAULTS[t.bet_type] !== undefined ? LAO_DEFAULTS[t.bet_type] : 20;
          } else {
            commRate = DEFAULT_COMM[t.bet_type] !== undefined ? DEFAULT_COMM[t.bet_type] : 15;
          }
          d.totalComm += amt * (commRate / 100);
        });

        // Build lottery type name
        const SUMMARY_LOTTERY_TYPE_NAMES: Record<string, string> = {
          lao: 'หวยลาว', thai: 'หวยไทย', hanoi: 'หวยฮานอย',
          stock: 'หวยหุ้น', yeekee: 'หวยยี่กี',
          lao_extra: 'หวยลาวพิเศษ', lao_vip: 'หวยลาว VIP'
        };
        const summaryTypeName = SUMMARY_LOTTERY_TYPE_NAMES[round.lottery_type] || round.lottery_type.toUpperCase();
        const roundDisplayDate = getRoundDisplayDate(round, false);

        // Build summary text
        let closingSummaryText = `📊 สรุปยอดรวมทั้งหมด: ${summaryTypeName}\n` +
          `📅 งวดวันที่: ${roundDisplayDate}\n` +
          `----------------------------------\n` +
          `💰 ยอดแทงรวม:  ฿${Math.round(totalBetsAmt).toLocaleString('th-TH')}\n` +
          `📤 ยอดที่ตีออก: ฿${Math.round(totalLayoffAmt).toLocaleString('th-TH')}\n` +
          `🛡️ ยอดเหลือในมือ: ฿${Math.round(keepAmountVal).toLocaleString('th-TH')}\n` +
          `----------------------------------\n` +
          `👥 จำนวนคนส่งโพย: ${uniqueUserIds.length} คน\n` +
          `ชื่อ/ยอดรวม/ค่าคอม/ยอดส่ง\n`;

        // Sort users by total bet descending
        const sortedUsers = uniqueUserIds.map(uid => ({
          uid,
          name: profilesMap[uid] || 'ไม่ระบุชื่อ',
          ...userMap.get(uid)!
        })).sort((a, b) => b.totalBet - a.totalBet);

        sortedUsers.forEach((u, idx) => {
          const net = Math.round(u.totalBet - u.totalComm);
          closingSummaryText += `${idx + 1}. ${u.name} ${Math.round(u.totalBet).toLocaleString('th-TH')}/${Math.round(u.totalComm).toLocaleString('th-TH')}/${net.toLocaleString('th-TH')}\n`;
        });

        // Add layoff dealer breakdown only if there are active transfers
        if (dealerMap.size > 0) {
          closingSummaryText += `----------------------------------\n`;
          closingSummaryText += `👥 ตีออกให้เจ้ามือ ${dealerMap.size} คน\n`;
          closingSummaryText += `ชื่อ/ยอดรวม/ค่าคอม/ยอดตี\n`;

          const sortedDealers = [...dealerMap.entries()].map(([name, data]) => ({
            name, ...data
          })).sort((a, b) => b.totalBet - a.totalBet);

          sortedDealers.forEach((d, idx) => {
            const net = Math.round(d.totalBet - d.totalComm);
            closingSummaryText += `${idx + 1}. ${d.name} ${Math.round(d.totalBet).toLocaleString('th-TH')}/${Math.round(d.totalComm).toLocaleString('th-TH')}/${net.toLocaleString('th-TH')}\n`;
          });
        }

        // Route closing summary notification
        let summaryGroups: any[] = [];
        if (job && job.result_notify_group_id) {
          const targetGid = await resolveTargetLineGroupId(job.result_notify_group_id);
          if (targetGid) {
            summaryGroups.push({ line_group_id: targetGid });
          } else {
            console.error(`[auto_close_notify] Could not resolve line_group_id for result_notify_group_id: ${job.result_notify_group_id}`);
          }
        } else {
          // Fallback/Legacy: Push to groups matching notify_round_summary = true
          const { data: fbGroups } = await supabase
            .from('line_groups')
            .select('line_group_id')
            .eq('dealer_id', round.dealer_id)
            .eq('notify_round_summary', true);
          if (fbGroups) {
            summaryGroups = fbGroups;
          }
        }

        // Disabled: do not send the round closing summary to the group automatically when closed
        /*
        if (summaryGroups && summaryGroups.length > 0) {
          try {
            const { flexMessage } = await generateRoundSummaryFlex(round, false);
            for (const sg of summaryGroups) {
              if (sg.line_group_id) {
                try {
                  await sendLinePush(sg.line_group_id, flexMessage);
                } catch (pushErr) {
                  console.error("Failed to send summary push:", pushErr);
                }
              }
            }
          } catch (flexErr) {
            console.error("Failed to generate Flex Message for closing summary, falling back to text:", flexErr);
            for (const sg of summaryGroups) {
              if (sg.line_group_id) {
                try {
                  await sendLinePush(sg.line_group_id, closingSummaryText);
                } catch (pushErr) {
                  console.error("Failed to send text summary push:", pushErr);
                }
              }
            }
          }
        }
        */
      } catch (automationErr) {
        console.error("Error in auto layoff or closing summary trigger:", automationErr);
      }

      // Mark the job as closed if it was run
      if (round.created_by_job_id) {
        await supabase
          .from('dealer_automation_jobs')
          .update({ last_closed_at: new Date().toISOString() })
          .eq('id', round.created_by_job_id);
      }

      return new Response(JSON.stringify({ success: true, round_id: roundId, groups_notified: sent }), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      })
    }

    if (apiPayload && apiPayload.action === 'auto_create_rounds') {
      const { data: secretRow } = await supabase
        .from('app_settings')
        .select('value')
        .eq('key', 'line_bot_cron_secret')
        .maybeSingle()

      const expectedSecret = secretRow?.value || ''
      const isCronAuthorized = Boolean(expectedSecret && apiPayload.secret === expectedSecret)
      let isManualJobTrigger = false
      let manualDealerId: string | null = null
      const requestedJobId = typeof apiPayload.job_id === 'string' && apiPayload.job_id.trim() ? apiPayload.job_id.trim() : null

      if (!isCronAuthorized) {
        if (requestedJobId) {
          const authHeader = req.headers.get('Authorization') || ''
          const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : ''
          if (token) {
            const { data: userData, error: userErr } = await supabase.auth.getUser(token)
            if (!userErr && userData?.user?.id) {
              manualDealerId = userData.user.id
              isManualJobTrigger = true
            }
          }
        }
        if (!isManualJobTrigger) {
          return new Response(JSON.stringify({ error: 'Unauthorized' }), {
            status: 401,
            headers: { ...corsHeaders, 'Content-Type': 'application/json' }
          })
        }
      }

      // 1. Fetch automation jobs (single target job for manual trigger, or all active jobs for cron)
      let jobs: any[] | null = null
      let jobsError: any = null
      if (isManualJobTrigger && requestedJobId) {
        const res = await supabase
          .from('dealer_automation_jobs')
          .select('*')
          .eq('id', requestedJobId)
          .eq('dealer_id', manualDealerId)
        jobs = res.data
        jobsError = res.error
      } else {
        const res = await supabase
          .from('dealer_automation_jobs')
          .select('*')
          .eq('is_active', true)
        jobs = res.data
        jobsError = res.error
      }

      // 2. Fetch legacy templates for fallback support (cron mode only)
      const { data: templates, error: templatesError } = isManualJobTrigger
        ? { data: [], error: null }
        : await supabase
            .from('dealer_lottery_templates')
            .select('*')
            .eq('is_auto_round_enabled', true)

      const results: any[] = [];
      const now = new Date(); // actual UTC timestamp — used for Date comparisons

      // Derive Bangkok time components from the actual timestamp
      const bkkParts = new Intl.DateTimeFormat("en-US", {
        timeZone: "Asia/Bangkok",
        year: "numeric", month: "2-digit", day: "2-digit",
        hour: "2-digit", minute: "2-digit", hour12: false,
        weekday: "short"
      }).formatToParts(now);
      const getPart = (type: string) => bkkParts.find(p => p.type === type)?.value || '';
      const bkkYear = getPart('year');
      const bkkMonth = getPart('month');
      const bkkDay = getPart('day');
      const bkkHour = getPart('hour') === '24' ? '00' : getPart('hour');
      const bkkMinute = getPart('minute');

      const roundDateStr = `${bkkYear}-${bkkMonth}-${bkkDay}`;
      const currentHourMin = `${bkkHour.padStart(2, '0')}:${bkkMinute.padStart(2, '0')}`;

      // Compute Bangkok day-of-week and day-of-month
      const bkkDate = new Date(parseInt(bkkYear), parseInt(bkkMonth) - 1, parseInt(bkkDay));
      const currentDayOfWeek = bkkDate.getDay(); // 0 = Sunday, 1 = Monday...
      const currentDayOfMonth = parseInt(bkkDay, 10);

      // Check if it is the last day of the month
      const nextDay = new Date(parseInt(bkkYear), parseInt(bkkMonth) - 1, parseInt(bkkDay) + 1);
      const isLastDayOfMonth = nextDay.getMonth() !== (parseInt(bkkMonth) - 1);

      // Helper: compute a Bangkok date string offset by N days from today
      const bkkDateStrWithOffset = (offsetDays: number) => {
        const d = new Date(parseInt(bkkYear), parseInt(bkkMonth) - 1, parseInt(bkkDay) + offsetDays);
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const dd = String(d.getDate()).padStart(2, '0');
        return `${y}-${m}-${dd}`;
      };

      const formatLocalDateTimeStr = (datePart: string, timePart: string) => {
        return `${datePart}T${timePart || '00:00'}:00+07:00`;
      }

      // Resolve exact close date (YYYY-MM-DD) for Monthly Range Picker (supports cross-month wrap like 'last' -> '1')
      const resolveMonthlyCloseDateStr = (openDateStr: string, closeDayRaw: string | number | null | undefined, fallbackOffset: number): string => {
        if (closeDayRaw === null || closeDayRaw === undefined || closeDayRaw === '') {
          return bkkDateStrWithOffset(fallbackOffset || 0);
        }
        const [yStr, mStr, dStr] = openDateStr.split('-');
        const year = parseInt(yStr, 10);
        const month = parseInt(mStr, 10); // 1..12
        const openDay = parseInt(dStr, 10);
        const daysInCurrentMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();

        if (String(closeDayRaw) === 'last') {
          return `${year}-${String(month).padStart(2, '0')}-${String(daysInCurrentMonth).padStart(2, '0')}`;
        }

        const targetDay = parseInt(String(closeDayRaw), 10);
        if (!Number.isFinite(targetDay) || targetDay < 1 || targetDay > 31) {
          return bkkDateStrWithOffset(fallbackOffset || 0);
        }

        if (targetDay >= openDay) {
          const clampedDay = Math.min(targetDay, daysInCurrentMonth);
          return `${year}-${String(month).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
        } else {
          // Cross-month wrap (e.g. open on 'last' / 29 / 30 / 31 -> close on 1 of next month)
          const nextMonth = month === 12 ? 1 : month + 1;
          const nextYear = month === 12 ? year + 1 : year;
          const daysInNextMonth = new Date(Date.UTC(nextYear, nextMonth, 0)).getUTCDate();
          const clampedDay = Math.min(targetDay, daysInNextMonth);
          return `${nextYear}-${String(nextMonth).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
        }
      };

      const LOTTERY_TYPE_NAMES: Record<string, string> = {
        lao: 'หวยพัฒนาลาว',
        thai: 'หวยรัฐบาลไทย',
        lao_extra: 'หวยลาวพิเศษ',
        lao_vip: 'หวยลาว VIP',
        yeekee: 'หวยยี่กี',
        stock: 'หวยหุ้น',
        hanoi: 'หวยฮานอย',
        other: 'หวยอื่นๆ'
      };

      // Process new style automation jobs (Window-based: openTimestamp <= now < closeTimestamp)
      console.log(`[auto_create] Started. manual=${isManualJobTrigger}, jobs=${(jobs||[]).length}, templates=${(templates||[]).length}, now=${currentHourMin}, date=${roundDateStr}, dow=${currentDayOfWeek}, dom=${currentDayOfMonth}`);
      for (const job of (jobs || [])) {
        try {
          console.log(`[auto_create] Job ${job.id}: name=${job.name}, type=${job.lottery_type}, mode=${job.schedule_mode}, days=${JSON.stringify(job.schedule_days)}, close_day=${job.close_day}, open=${job.open_time}, close=${job.close_time}, slots=${Array.isArray(job.round_slots) ? job.round_slots.length : 0}, active=${job.is_active}`);

          // Build slots list (multi-slot sequential per day OR single slot fallback)
          const rawSlots = Array.isArray(job.round_slots) && job.round_slots.length > 1
            ? [...job.round_slots].sort((a: any, b: any) => String(a.open_time || '').localeCompare(String(b.open_time || '')))
            : null;
          const isMultiSlot = !!rawSlots;
          const slotsToProcess = rawSlots
            ? rawSlots.map((s: any, idx: number) => ({
                slot: Number(s.slot) || (idx + 1),
                name: (s.name || '').trim(),
                open_time: String(s.open_time || job.open_time || '06:00').slice(0, 5),
                close_time: String(s.close_time || job.close_time || '20:15').slice(0, 5)
              }))
            : [{
                slot: null as number | null,
                name: '',
                open_time: String(job.open_time || '06:00').slice(0, 5),
                close_time: String(job.close_time || '20:15').slice(0, 5)
              }];

          // Fetch default template settings once per job
          const { data: tmpl } = await supabase
            .from('dealer_lottery_templates')
            .select('*')
            .eq('dealer_id', job.dealer_id)
            .eq('lottery_type', job.lottery_type)
            .maybeSingle();

          let matchedAnySlotWindow = false;

          for (const slotItem of slotsToProcess) {
            const slotOpenTime = slotItem.open_time;
            const slotCloseTime = slotItem.close_time;
            const sessionNum = isMultiSlot ? slotItem.slot : null;

            // Window-based check: is `now` inside [openTimestamp, closeTimestamp) for this job + slot?
            const activeWindow = resolveActiveRoundWindow(job, slotOpenTime, slotCloseTime, isMultiSlot, now);
            if (!activeWindow) {
              continue;
            }
            matchedAnySlotWindow = true;

            const closeDateStr = activeWindow.closeDateStr;
            const openTimestamp = activeWindow.openTimestamp;
            const closeTimestamp = activeWindow.closeTimestamp;

            // Per-cycle deduplication (skipped only when dealer explicitly clicks "สร้างงวดทันที")
            // Checks ALL rounds for this (job, closeDateStr, session_number) INCLUDING soft-deleted ones
            // so intentionally deleted rounds do NOT respawn automatically in the same cycle.
            if (!isManualJobTrigger) {
              let cycleQuery = supabase
                .from('lottery_rounds')
                .select('id')
                .eq('created_by_job_id', job.id)
                .eq('round_date', closeDateStr)
                .limit(1);

              if (sessionNum !== null) {
                cycleQuery = cycleQuery.eq('session_number', sessionNum);
              } else {
                cycleQuery = cycleQuery.is('session_number', null);
              }

              const { data: existingCycleRound } = await cycleQuery.maybeSingle();
              if (existingCycleRound) {
                results.push({ job_id: job.id, session: sessionNum, status: 'skipped', reason: 'already_created_for_cycle' });
                continue;
              }

              // Extra guard for single-slot jobs: if an empty/test round was hard-deleted after creation
              // within this same window, last_created_at still falls inside [openTimestamp, closeTimestamp).
              if (!isMultiSlot && (job.creation_frequency || 'once_per_day') !== 'unlimited' && wasJobCreatedInWindow(job.last_created_at, activeWindow)) {
                results.push({ job_id: job.id, session: sessionNum, status: 'skipped', reason: 'already_created_for_cycle' });
                continue;
              }
            }

            const baseLotteryName = job.name || LOTTERY_TYPE_NAMES[job.lottery_type] || 'หวยอัตโนมัติ';
            const lotteryName = isMultiSlot
              ? `${baseLotteryName} (${slotItem.name || `รอบ ${sessionNum}`})`
              : baseLotteryName;

            // Check for overlapping active rounds
            const { data: existingRounds } = await supabase
              .from('lottery_rounds')
              .select('id, open_time, close_time, status, created_by_job_id')
              .eq('dealer_id', job.dealer_id)
              .eq('lottery_type', job.lottery_type)
              .is('dealer_deleted_at', null)
              .is('audit_locked_at', null)
              .not('status', 'in', '("closed","announced","cancelled")');

            console.log(`[auto_create] Job ${job.id} slot=${sessionNum ?? 'single'}: existingRounds=${JSON.stringify(existingRounds)}, newOpen=${openTimestamp}, newClose=${closeTimestamp}`);

            const hasOverlap = (existingRounds || []).some((r: any) => {
              const extOpen = new Date(r.open_time);
              const extClose = new Date(r.close_time);
              const newOpen = new Date(openTimestamp);
              const newClose = new Date(closeTimestamp);

              const overlap = (r.status !== 'closed' && r.status !== 'announced' && r.status !== 'cancelled' && now < extClose) &&
                     (newOpen < extClose && newClose > extOpen);
              if (overlap) console.log(`[auto_create] Job ${job.id}: OVERLAP with round ${r.id} (status=${r.status}, open=${r.open_time}, close=${r.close_time})`);
              return overlap;
            });

            if (hasOverlap) {
              console.log(`[auto_create] Job ${job.id} slot=${sessionNum ?? 'single'}: SKIP - overlapping_active_round`);
              results.push({ job_id: job.id, session: sessionNum, status: 'skipped', reason: 'overlapping_active_round' });
              continue;
            }

            console.log(`[auto_create] Job ${job.id} slot=${sessionNum ?? 'single'}: PROCEEDING to create round`);

            const shouldStartActive = job.round_initial_active !== false;
            const roundInactiveMessage = (job.round_inactive_message || '').trim() || 'ขณะนี้ระบบปิดรับแทงอยู่ กรุณารอให้ระบบเปิดรับก่อนนะคะ';

            // Insert new round (round_date = closeDateStr per Domain Rule #1)
            const { data: round, error: insertError } = await supabase
              .from('lottery_rounds')
              .insert({
                dealer_id: job.dealer_id,
                lottery_type: job.lottery_type,
                lottery_name: lotteryName,
                round_date: closeDateStr,
                open_time: openTimestamp,
                close_time: closeTimestamp,
                session_number: sessionNum,
                delete_before_minutes: tmpl?.delete_before_minutes || 30,
                delete_after_submit_minutes: tmpl?.delete_after_submit_minutes || 120,
                currency_symbol: tmpl?.currency_symbol || '฿',
                currency_name: tmpl?.currency_name || 'บาท',
                set_prices: tmpl?.set_prices || {},
                notify_close_to_groups: job.layoff_notify_group_enabled || false,
                created_by_job_id: job.id,
                is_active: shouldStartActive,
                inactive_message: roundInactiveMessage
              })
              .select('id')
              .single()

            if (insertError || !round) {
              console.error(`Error inserting round for job ${job.id}:`, insertError);
              results.push({ job_id: job.id, session: sessionNum, status: 'failed', error: insertError?.message });
              continue;
            }

            // Insert type limits from defaults if any exist
            if (tmpl && tmpl.type_limits && typeof tmpl.type_limits === 'object') {
              const typeLimitsData = Object.entries(tmpl.type_limits).map(([betType, maxAmount]) => {
                const specificTime = tmpl.type_close_times?.[betType];
                let specificCloseTimestamp = null;
                if (specificTime && !isMultiSlot) {
                  specificCloseTimestamp = formatLocalDateTimeStr(closeDateStr, specificTime);
                }
                return {
                  round_id: round.id,
                  bet_type: betType,
                  max_per_number: typeof maxAmount === 'number' ? maxAmount : 0,
                  payout_rate: 0,
                  close_time: specificCloseTimestamp,
                  close_time_behavior: tmpl.type_close_time_behaviors?.[betType] || 'close_immediately'
                };
              });

              if (typeLimitsData.length > 0) {
                const { error: limitsError } = await supabase
                  .from('type_limits')
                  .insert(typeLimitsData);
                if (limitsError) {
                  console.error(`Error inserting type limits for round ${round.id}:`, limitsError);
                }
              }
            }

            // Fetch LINE groups configured to receive round created notification
            let groupsQuery = supabase
              .from('line_groups')
              .select('line_group_id, group_name')
              .eq('dealer_id', job.dealer_id)
              .eq('is_active', true);

            if (job.open_notify_group_id) {
              const targetGid = await resolveTargetLineGroupId(job.open_notify_group_id);
              if (targetGid) {
                groupsQuery = groupsQuery.eq('line_group_id', targetGid);
              } else {
                groupsQuery = groupsQuery.eq('id', job.open_notify_group_id);
              }
            } else {
              // When sending to "all groups", notify all active groups of this lottery type
              groupsQuery = groupsQuery.eq('lottery_type', job.lottery_type);
            }

            const { data: groups } = await groupsQuery;

            if (shouldStartActive && groups && groups.length > 0 && job.open_notify_enabled !== false) {
              // Build the open-round notification from the customizable template (or default)
              const deleteBeforeMin = tmpl?.delete_before_minutes || 30;
              const closeTimeMinus30 = subtractMinutesToHHMM(closeDateStr, slotCloseTime, deleteBeforeMin);
              const roundDisplayDate = getRoundDisplayDate({ round_date: closeDateStr, close_time: closeTimestamp }, false);
              const closeDisplayDate = getRoundDisplayDate({ round_date: closeDateStr, close_time: closeTimestamp }, false);
              const notifyTemplate = job.open_notify_message || getDefaultOpenNotifyTemplate(job.lottery_type);
              const announceText = renderOpenNotifyMessage(notifyTemplate, {
                'ประเภทหวย': lotteryName,
                'งวดวันที่': roundDisplayDate,
                'วันที่ปิดงวด': closeDisplayDate,
                'เวลาปิดงวด': slotCloseTime,
                'เวลาปิดงวด-30 นาที': closeTimeMinus30
              });

              for (const g of groups) {
                if (g.line_group_id) {
                  try {
                    await sendLinePush(g.line_group_id, announceText);
                  } catch (pushErr) {
                    console.error(`Error sending LINE push notification for round creation to group ${g.line_group_id}:`, pushErr);
                  }
                }
              }
            }

            // Update job last_created_at
            await supabase
              .from('dealer_automation_jobs')
              .update({ last_created_at: new Date().toISOString() })
              .eq('id', job.id);

            results.push({ job_id: job.id, session: sessionNum, status: 'success', round_id: round.id });
          }

          if (!matchedAnySlotWindow && isManualJobTrigger) {
            results.push({ job_id: job.id, status: 'skipped', reason: 'outside_schedule_window' });
          }
        } catch (itemErr: any) {
          console.error(`Error processing job ${job.id}:`, itemErr);
          results.push({ job_id: job.id, status: 'error', error: itemErr.message });
        }
      }

      // Fetch existing automation jobs (both active and inactive) to check dealer migration
      const { data: allJobsForDealer } = await supabase
        .from('dealer_automation_jobs')
        .select('dealer_id, lottery_type');
      
      const configuredJobKeys = new Set(
        (allJobsForDealer || []).map((j: any) => `${j.dealer_id}|${j.lottery_type}`)
      );

      // Process legacy templates (only for fallback compatibility when NO automation job exists for that lottery type)
      for (const template of (templates || [])) {
        const jobKey = `${template.dealer_id}|${template.lottery_type}`;
        if (configuredJobKeys.has(jobKey)) {
          // Dealer has configured an automation job for this lottery type; ignore legacy template to respect job settings
          console.log(`[auto_create] Skipping legacy template for dealer ${template.dealer_id} (${template.lottery_type}) because an automation job exists.`);
          continue;
        }

        try {
          let shouldCreate = false;
          const scheduleDays = Array.isArray(template.schedule_days) ? template.schedule_days : [];

          if (template.schedule_mode === 'weekly') {
            if (scheduleDays.includes(currentDayOfWeek)) {
              shouldCreate = true;
            }
          } else if (template.schedule_mode === 'monthly') {
            if (scheduleDays.includes(currentDayOfMonth) || (scheduleDays.includes('last') && isLastDayOfMonth)) {
              shouldCreate = true;
            }
          }

          if (!shouldCreate) continue;
          if (currentHourMin < template.open_time) continue;
          if (currentHourMin >= template.close_time) {
            results.push({ template_id: template.id, status: 'skipped', reason: 'past_close_time' });
            continue;
          }

          const closeDateStr = bkkDateStrWithOffset(template.close_day_offset || 0);

          const openTimestamp = formatLocalDateTimeStr(roundDateStr, template.open_time);
          const closeTimestamp = formatLocalDateTimeStr(closeDateStr, template.close_time);
          const lotteryName = LOTTERY_TYPE_NAMES[template.lottery_type] || 'หวยอัตโนมัติ';

          // Check for overlapping active rounds
          const { data: existingRounds } = await supabase
            .from('lottery_rounds')
            .select('open_time, close_time, status')
            .eq('dealer_id', template.dealer_id)
            .eq('lottery_type', template.lottery_type)
            .is('dealer_deleted_at', null)
        .is('audit_locked_at', null)
            .not('status', 'in', '("closed","announced","cancelled")');

          const hasOverlap = (existingRounds || []).some((r: any) => {
            const extOpen = new Date(r.open_time);
            const extClose = new Date(r.close_time);
            const newOpen = new Date(openTimestamp);
            const newClose = new Date(closeTimestamp);

            return (r.status !== 'closed' && r.status !== 'announced' && r.status !== 'cancelled' && now < extClose) &&
                   (newOpen < extClose && newClose > extOpen);
          });

          if (hasOverlap) {
            results.push({ template_id: template.id, status: 'skipped', reason: 'overlapping_active_round' });
            continue;
          }

          // Insert new round
          const { data: round, error: insertError } = await supabase
            .from('lottery_rounds')
            .insert({
              dealer_id: template.dealer_id,
              lottery_type: template.lottery_type,
              lottery_name: lotteryName,
              round_date: roundDateStr,
              open_time: openTimestamp,
              close_time: closeTimestamp,
              delete_before_minutes: template.delete_before_minutes,
              delete_after_submit_minutes: template.delete_after_submit_minutes,
              currency_symbol: template.currency_symbol || '฿',
              currency_name: template.currency_name || 'บาท',
              set_prices: template.set_prices || {},
              notify_close_to_groups: template.notify_close_to_groups || false,
              is_active: true,
              inactive_message: DEFAULT_INACTIVE_ROUND_MESSAGE
            })
            .select('id')
            .single()

          if (insertError || !round) {
            console.error(`Error inserting round for legacy template ${template.id}:`, insertError);
            results.push({ template_id: template.id, status: 'failed', error: insertError?.message });
            continue;
          }

          // Insert type limits
          if (template.type_limits && typeof template.type_limits === 'object') {
            const typeLimitsData = Object.entries(template.type_limits).map(([betType, maxAmount]) => {
              const specificTime = template.type_close_times?.[betType];
              let specificCloseTimestamp = null;
              if (specificTime) {
                specificCloseTimestamp = formatLocalDateTimeStr(closeDateStr, specificTime);
              }
              return {
                round_id: round.id,
                bet_type: betType,
                max_per_number: typeof maxAmount === 'number' ? maxAmount : 0,
                payout_rate: 0,
                close_time: specificCloseTimestamp,
                close_time_behavior: template.type_close_time_behaviors?.[betType] || 'close_immediately'
              };
            });

            if (typeLimitsData.length > 0) {
              const { error: limitsError } = await supabase
                .from('type_limits')
                .insert(typeLimitsData);
              if (limitsError) {
                console.error(`Error inserting type limits for legacy round ${round.id}:`, limitsError);
              }
            }
          }

          // Fetch LINE groups configured to receive round created notification
          let groupsQuery = supabase
            .from('line_groups')
            .select('line_group_id, group_name')
            .eq('dealer_id', template.dealer_id)
            .eq('is_active', true);

          if (template.open_notify_group_id) {
            const targetGid = await resolveTargetLineGroupId(template.open_notify_group_id);
            if (targetGid) {
              groupsQuery = groupsQuery.eq('line_group_id', targetGid);
            } else {
              groupsQuery = groupsQuery.eq('id', template.open_notify_group_id);
            }
          } else {
            // When sending to "all groups", notify all active groups of this lottery type
            groupsQuery = groupsQuery.eq('lottery_type', template.lottery_type);
          }
          const { data: groups } = await groupsQuery;

          if (groups && groups.length > 0 && template.open_notify_enabled !== false) {
            // Build the open-round notification from the customizable template (or default)
            const deleteBeforeMin = template.delete_before_minutes || 30;
            const closeTimeMinus30 = subtractMinutesToHHMM(closeDateStr, template.close_time, deleteBeforeMin);
            const roundDisplayDate = getRoundDisplayDate({ round_date: roundDateStr, close_time: closeTimestamp }, false);
            const closeDisplayDate = getRoundDisplayDate({ round_date: closeDateStr, close_time: closeTimestamp }, false);
            const notifyTemplate = template.open_notify_message || getDefaultOpenNotifyTemplate(template.lottery_type);
            const announceText = renderOpenNotifyMessage(notifyTemplate, {
              'ประเภทหวย': lotteryName,
              'งวดวันที่': roundDisplayDate,
              'วันที่ปิดงวด': closeDisplayDate,
              'เวลาปิดงวด': template.close_time,
              'เวลาปิดงวด-30 นาที': closeTimeMinus30
            });

            for (const g of groups) {
              if (g.line_group_id) {
                try {
                  await sendLinePush(g.line_group_id, announceText);
                } catch (pushErr) {
                  console.error(`Error sending LINE push notification for round creation to group ${g.line_group_id}:`, pushErr);
                }
              }
            }
          }

          results.push({ template_id: template.id, status: 'success', round_id: round.id });
        } catch (itemErr: any) {
          console.error(`Error processing template ${template.id}:`, itemErr);
          results.push({ template_id: template.id, status: 'error', error: itemErr.message });
        }
      }

      return new Response(JSON.stringify({ success: true, results }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 200
      })
    }

    if (apiPayload && apiPayload.action === 'central_crawl_results') {
      const { data: secretRow } = await supabase
        .from('app_settings')
        .select('value')
        .eq('key', 'line_bot_cron_secret')
        .maybeSingle()

      const expectedSecret = secretRow?.value || ''
      if (!expectedSecret || apiPayload.secret !== expectedSecret) {
        return new Response(JSON.stringify({ error: 'Unauthorized' }), {
          status: 401,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        })
      }

      const debugLogs: string[] = [];
      let uniquePending: any[] = [];
      const isManualTrigger = !!(apiPayload.lottery_type && apiPayload.round_date);
      debugLogs.push(`isManualTrigger: ${isManualTrigger}`);
      debugLogs.push(`payload: ${JSON.stringify(apiPayload)}`);

      if (isManualTrigger) {
        // Fetch the specific round to get its close_time or other info if exists
        const { data: specRound } = await supabase
          .from('lottery_rounds')
          .select('lottery_type, round_date, close_time')
          .eq('lottery_type', apiPayload.lottery_type)
          .eq('round_date', apiPayload.round_date)
          .is('dealer_deleted_at', null)
        .is('audit_locked_at', null)
          .limit(1)
          .maybeSingle();

        debugLogs.push(`specRound: ${JSON.stringify(specRound)}`);
        if (specRound) {
          uniquePending = [specRound];
        } else {
          // If no active dealer round exists for this date/type (e.g. adhoc search), construct a mock one
          uniquePending = [{
            lottery_type: apiPayload.lottery_type,
            round_date: apiPayload.round_date,
            close_time: new Date().toISOString()
          }];
        }
      } else {
        // 1. Find distinct (lottery_type, round_date) of closed rounds that are not announced
        const { data: pendingRounds, error: roundsErr } = await supabase
          .from('lottery_rounds')
          .select('lottery_type, round_date, close_time')
          .eq('status', 'closed')
          .eq('is_result_announced', false)
          .is('dealer_deleted_at', null)
        .is('audit_locked_at', null)
          .order('round_date', { ascending: true });

        if (roundsErr) {
          console.error("Error fetching pending rounds for crawl:", roundsErr);
          return new Response(JSON.stringify({ error: roundsErr.message }), {
            status: 500,
            headers: { ...corsHeaders, 'Content-Type': 'application/json' }
          });
        }

        if (pendingRounds && pendingRounds.length > 0) {
          const seenKeys = new Set();
          for (const r of pendingRounds) {
            const key = `${r.lottery_type}:${r.round_date}`;
            if (!seenKeys.has(key)) {
              seenKeys.add(key);
              uniquePending.push(r);
            }
          }
        }
      }

      if (uniquePending.length === 0) {
        return new Response(JSON.stringify({ success: true, message: "No pending closed rounds to crawl." }), {
          status: 200,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        });
      }

      // Load API Key & Model
      const { data: settingsRows } = await supabase
        .from('app_settings')
        .select('key, value')
        .in('key', ['openrouter_api_key', 'openrouter_model']);

      const openRouterKeyRow = settingsRows?.find(r => r.key === 'openrouter_api_key');
      const openRouterModelRow = settingsRows?.find(r => r.key === 'openrouter_model');

      const AI_API_KEY = openRouterKeyRow?.value || Deno.env.get('OPENROUTER_API_KEY') || '';
      const AI_MODEL = openRouterModelRow?.value || 'google/gemini-2.5-flash:online';

      if (!AI_API_KEY) {
        console.error("Missing OpenRouter API Key in app_settings or environment");
        return new Response(JSON.stringify({ error: "Missing OpenRouter API Key" }), {
          status: 500,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        });
      }

      const crawlResults = [];

      for (const r of uniquePending) {
        const { lottery_type, round_date } = r;
        const session_number = Number(r.session_number || 0);
        debugLogs.push(`Starting loop iteration for lottery_type=${lottery_type}, round_date=${round_date}, session_number=${session_number}`);

        try {
          // Check if already exists in central_lottery_results
          const { data: existingCentral, error: centralErr } = await supabase
            .from('central_lottery_results')
            .select('*')
            .eq('lottery_type', lottery_type)
            .eq('round_date', round_date)
            .eq('session_number', session_number)
            .maybeSingle();

          debugLogs.push(`Checked existingCentral: error=${JSON.stringify(centralErr)}, exists=${!!existingCentral}`);

          let winNumbers = null;
          let sourceUrlUsed = null;

          if (existingCentral && !isManualTrigger) {
            winNumbers = existingCentral.win_number_all;
            sourceUrlUsed = "central_cache";
            debugLogs.push("Using cached central results");
          } else {
            debugLogs.push("Bypassing cache, checking database announced fallback");
            // Check if any dealer has already manually announced results for this round
            const { data: announcedRound, error: annErr } = await supabase
              .from('lottery_rounds')
              .select('winning_numbers')
              .eq('lottery_type', lottery_type)
              .eq('round_date', round_date)
              .eq('is_result_announced', true)
              .not('winning_numbers', 'is', null)
              .limit(1)
              .maybeSingle();

            debugLogs.push(`Checked announced fallback: error=${JSON.stringify(annErr)}, exists=${!!announcedRound}`);

            if (announcedRound && announcedRound.winning_numbers) {
              winNumbers = announcedRound.winning_numbers;
              sourceUrlUsed = "database_announced_round";
              debugLogs.push(`Found announced results in database lottery_rounds: ${JSON.stringify(winNumbers)}`);

              // Derive canonical primary/secondary numbers from winNumbers to store in central_lottery_results
              let primaryNumber: string | null = null;
              let secondaryNumber: string | null = null;
              let threeDigitSets: string[] | null = null;

              if (lottery_type === 'thai') {
                primaryNumber = winNumbers['6_top'] || null;
                secondaryNumber = winNumbers['2_bottom'] || null;
                threeDigitSets = winNumbers['3_bottom'] || null;
              } else if (lottery_type === 'lao' || lottery_type === 'hanoi') {
                primaryNumber = winNumbers['4_set'] || null;
                secondaryNumber = winNumbers['2_bottom'] || null;
              } else if (lottery_type === 'stock') {
                primaryNumber = winNumbers['2_top'] || null;
                secondaryNumber = winNumbers['2_bottom'] || null;
              } else if (isMalayLotteryType(lottery_type)) {
                primaryNumber = winNumbers['prize_1'] || null;
                secondaryNumber = winNumbers['prize_2'] || null;
              } else {
                primaryNumber = winNumbers['4_set'] || winNumbers['6_top'] || null;
                secondaryNumber = winNumbers['2_bottom'] || null;
              }

              // Store to central_lottery_results
              const { error: insErr } = await supabase
                .from('central_lottery_results')
                .upsert({
                  lottery_type,
                  round_date,
                  session_number,
                  primary_number: primaryNumber,
                  secondary_number: secondaryNumber,
                  three_digit_sets: threeDigitSets,
                  win_number_3_top: winNumbers['3_top'] || null,
                  win_number_2_bottom: winNumbers['2_bottom'] || null,
                  win_number_3_tod: winNumbers['3_top'] || null,
                  win_number_all: winNumbers,
                  is_verified: true,
                  updated_at: new Date().toISOString()
                }, {
                  onConflict: 'lottery_type,round_date,session_number'
                });

              if (insErr) {
                debugLogs.push(`Failed to save fallback to central_lottery_results: ${JSON.stringify(insErr)}`);
                throw new Error(`Failed to save to central_lottery_results: ${insErr.message || JSON.stringify(insErr)}`);
              }
              debugLogs.push("Successfully saved fallback to central_lottery_results");

              // Update job status to 'success'
              await supabase
                .from('central_ai_search_jobs')
                .update({
                  status: 'success',
                  updated_at: new Date().toISOString()
                })
                .eq('lottery_type', lottery_type)
                .eq('round_date', round_date)
                .eq('session_number', session_number);

            } else {
              debugLogs.push("No announced fallback found, starting search job flow");
              // Check central_ai_search_jobs status and retries
              const { data: job, error: jobErr } = await supabase
                .from('central_ai_search_jobs')
                .select('*')
                .eq('lottery_type', lottery_type)
                .eq('round_date', round_date)
                .eq('session_number', session_number)
                .maybeSingle();

              debugLogs.push(`Checked central_ai_search_jobs: error=${JSON.stringify(jobErr)}, job=${JSON.stringify(job)}`);

            const retryCount = job?.retry_count || 0;
            const maxRetries = 5;

            if (!isManualTrigger && retryCount >= maxRetries) {
              console.log(`Crawl skipped for ${lottery_type} on ${round_date}: Max retries (${maxRetries}) exhausted.`);
              crawlResults.push({ lottery_type, round_date, status: 'skipped_max_retries' });
              continue;
            }

            if (!isManualTrigger && job && job.status === 'success') {
              console.log(`Crawl skipped for ${lottery_type} on ${round_date}: Job already successful.`);
              continue;
            }

            // Calculate minutes since close time
            if (!isManualTrigger) {
              const closeTime = r.close_time ? new Date(r.close_time) : null;
              if (closeTime) {
                const now = new Date();
                const diffMins = (now.getTime() - closeTime.getTime()) / (1000 * 60);
                const requiredMins = (retryCount + 1) * 10;
                if (diffMins < requiredMins) {
                  console.log(`Crawl deferred for ${lottery_type} on ${round_date}: closeTime was ${r.close_time}, diffMins=${diffMins.toFixed(1)} < requiredMins=${requiredMins}`);
                  crawlResults.push({ lottery_type, round_date, status: 'deferred', reason: `diffMins < ${requiredMins}` });
                  continue;
                }
              }
            }

            // Upsert job status to 'running'
            await supabase
              .from('central_ai_search_jobs')
              .upsert({
                lottery_type,
                round_date,
                session_number,
                status: 'running',
                retry_count: isManualTrigger ? retryCount : retryCount + 1,
                last_attempt_at: new Date().toISOString()
              }, {
                onConflict: 'lottery_type,round_date,session_number'
              });

            // Fetch remembered sources
            const { data: sources } = await supabase
              .from('central_lottery_sources')
              .select('source_url')
              .eq('lottery_type', lottery_type)
              .order('success_count', { ascending: false })
              .limit(5);

            const sourceUrlsStr = (sources || []).map(s => s.source_url).join('\n');

            let closeDateStr = round_date;
            if (r.close_time) {
              try {
                const dateObj = new Date(r.close_time);
                // Convert UTC to GMT+7 (Thailand timezone)
                const localTime = new Date(dateObj.getTime() + (7 * 60 * 60 * 1000));
                const y = localTime.getUTCFullYear();
                const m = String(localTime.getUTCMonth() + 1).padStart(2, '0');
                const d = String(localTime.getUTCDate()).padStart(2, '0');
                closeDateStr = `${y}-${m}-${d}`;
                debugLogs.push(`Derived local close date: ${closeDateStr} from close_time: ${r.close_time}`);
              } catch (err) {
                console.error("Error parsing close_time for query date:", err);
              }
            }

            let yearPart = 2026;
            let monthPart = '01';
            let dayPart = '01';
            let beYear = 2569;
            try {
              const parts = closeDateStr.split('-');
              if (parts.length === 3) {
                yearPart = parseInt(parts[0]);
                monthPart = parts[1];
                dayPart = parts[2];
                beYear = yearPart + 543;
              }
            } catch (e) {
              console.error("Error splitting closeDateStr:", e);
            }

            let queryYear = yearPart;
            let queryBE = beYear;
            let queryRoundDate = closeDateStr;

            // Dynamically detect year offset between machine clock and real-world internet
            try {
              const pingRes = await fetch("https://openrouter.ai/api/v1/models", { method: "HEAD" });
              const dateHeader = pingRes.headers.get("date");
              if (dateHeader) {
                const realDate = new Date(dateHeader);
                const realYear = realDate.getUTCFullYear();
                const machineYear = new Date().getUTCFullYear();
                const yearOffset = machineYear - realYear;
                if (yearOffset !== 0) {
                  queryYear = yearPart - yearOffset;
                  queryBE = beYear - yearOffset;
                  queryRoundDate = `${queryYear}-${monthPart}-${dayPart}`;
                  console.log(`[AI Search] Detected year offset of ${yearOffset} years. Adjusting query date to ${queryRoundDate} (BE: ${queryBE})`);
                }
              }
            } catch (err) {
              console.error("[AI Search] Failed to check real-world date offset:", err);
            }

            let dateBE = '';
            try {
              const monthNamesThai = [
                "มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน",
                "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"
              ];
              const monthShortThai = [
                "ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.",
                "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."
              ];
              
              const mIdx = parseInt(monthPart) - 1;
              const monthName = monthNamesThai[mIdx] || '';
              const monthShort = monthShortThai[mIdx] || '';
              const dInt = parseInt(dayPart);
              
              dateBE = `${dInt}/${parseInt(monthPart)}/${queryBE} (also written as "${dInt} ${monthName} ${queryBE}" or "${dInt} ${monthShort} ${queryBE}" or just year ${queryBE})`;
            } catch (err) {
              console.error("Error formatting dateBE:", err);
            }

            const systemPrompt = `You are a precise lottery result search grounding assistant. You query web search to find exact winning lottery numbers. 
You MUST respond with a JSON object in this format (no markdown, no explanations, no trailing text):
For Lao/Hanoi: {"success":true,"found":true,"source_url":"https://...","numbers":{"primary_4_digit":"1234"}}
For Thai: {"success":true,"found":true,"source_url":"https://...","numbers":{"official_6_digit":"123456","bottom_2_digit":"78","three_digit_front":["123","456"],"three_digit_back":["789","012"]}}
For Stock: {"success":true,"found":true,"source_url":"https://...","numbers":{"index_2_digit":"56","change_2_digit":"78"}}
For Malaysia 4D (Magnum 4D / Sports Toto / Da Ma Cai): {"success":true,"found":true,"source_url":"https://...","numbers":{"prize_1":"1234","prize_2":"5678","prize_3":"9012","special":["1111","2222","3333","4444","5555","6666","7777","8888","9999","0000"],"consolation":["1010","2020","3030","4040","5050","6060","7070","8080","9090","0101"]}}
If not found, return: {"success":true,"found":false}

CRITICAL: You must verify that the draw date of the lottery results in the search page matches the requested date EXACTLY. If the latest results available on the web are for a different date (e.g. an older draw date), you MUST return {"success":true,"found":false}. Do NOT return results for a different date.`;

            let userPrompt = '';
            if (lottery_type === 'thai') {
              userPrompt = `Find the official Thai Government Lottery (สลากกินแบ่งรัฐบาล) winning numbers for draw date ${queryRoundDate} (${dateBE}). Identify the 6-digit 1st prize (รางวัลที่ 1) and the last 2 digits (เลขท้าย 2 ตัว).`;
            } else if (lottery_type === 'lao' || lottery_type === 'hanoi') {
              const lotteryLabel = lottery_type === 'lao' ? 'Lao lottery (หวยลาว / หวยพัฒนา)' : 'Hanoi lottery (หวยฮานอย)';
              userPrompt = `Find the official ${lotteryLabel} winning numbers for draw date ${queryRoundDate} (${dateBE}). Identify the 4-digit winning number.`;
            } else if (lottery_type === 'stock') {
              userPrompt = `Find the official stock index closing and change/delta values for Thai stock lottery (หวยหุ้น) for date ${queryRoundDate} (${dateBE}).`;
            } else if (isMalayLotteryType(lottery_type)) {
              const providerLabel =
                lottery_type === 'malay_magnum'
                  ? 'Magnum 4D (หวยมาเลย์ แม็กนั่ม 4D)'
                  : lottery_type === 'malay_toto'
                    ? 'Sports Toto 4D (หวยมาเลย์ สปอร์ตโตโต้ 4D)'
                    : 'Da Ma Cai 1+3D (หวยมาเลย์ ดามาชัย 1+3D)';
              userPrompt = `Find the official Malaysia ${providerLabel} winning numbers for draw date ${queryRoundDate} (${dateBE}). Return all 23 official 4-digit numbers: 1st Prize (prize_1), 2nd Prize (prize_2), 3rd Prize (prize_3), 10 Special prizes (special array of 10 4-digit strings), and 10 Consolation prizes (consolation array of 10 4-digit strings).`;
            } else {
              // Fallback generic prompt for unsupported/legacy lottery types
              userPrompt = `Find the winning numbers of ${lottery_type} lottery for date ${queryRoundDate} (${dateBE}).`;
            }

            debugLogs.push(`Constructed clean userPrompt: "${userPrompt}"`);

            // Call OpenRouter
            const openaiResponse = await fetch('https://openrouter.ai/api/v1/chat/completions', {
              method: 'POST',
              headers: {
                'Authorization': `Bearer ${AI_API_KEY}`,
                'Content-Type': 'application/json',
                'HTTP-Referer': SUPABASE_URL,
                'X-Title': 'LaoLotto Centralized AI Crawler'
              },
              body: JSON.stringify({
                model: AI_MODEL,
                messages: [
                  { role: 'system', content: systemPrompt },
                  { role: 'user', content: userPrompt }
                ],
                temperature: 0.1,
                max_tokens: isMalayLotteryType(lottery_type) ? 1500 : 1000
              })
            });

            if (!openaiResponse.ok) {
              const errText = await openaiResponse.text();
              throw new Error(`OpenRouter API returned error ${openaiResponse.status}: ${errText}`);
            }

            const responseData = await openaiResponse.json();
            debugLogs.push(`Full OpenRouter response: ${JSON.stringify(responseData)}`);
            let aiText = responseData?.choices?.[0]?.message?.content || '';
            debugLogs.push(`OpenRouter response choices content: "${aiText}"`);
            
            // Clean markdown
            aiText = aiText.replace(/```json|```/g, '').trim();
            const parsed = JSON.parse(aiText);
            debugLogs.push(`Parsed JSON content: ${JSON.stringify(parsed)}`);

            if (parsed.success && parsed.found && parsed.numbers) {
              const raw = parsed.numbers;
              sourceUrlUsed = parsed.source_url || 'unknown';
              debugLogs.push(`Results found in response. numbers: ${JSON.stringify(raw)}, source: ${sourceUrlUsed}`);

              // Derive the canonical winning_numbers object per lottery type.
              // Only the "primary" (and for thai/stock, "secondary") numbers are
              // independently drawn - everything else is computed from them so
              // dealers' auto-import always receives a complete, correct set.
              let primaryNumber: string | null = null;
              let secondaryNumber: string | null = null;
              let threeDigitSets: string[] | null = null;
              let derivedAll: Record<string, any> = {};

              if (lottery_type === 'thai') {
                primaryNumber = raw.official_6_digit || null;
                secondaryNumber = raw.bottom_2_digit || null;
                const front = Array.isArray(raw.three_digit_front) ? raw.three_digit_front : [];
                const back = Array.isArray(raw.three_digit_back) ? raw.three_digit_back : [];
                threeDigitSets = [...front, ...back];
                if (primaryNumber && primaryNumber.length === 6) {
                  derivedAll = {
                    '6_top': primaryNumber,
                    '3_top': primaryNumber.slice(-3),
                    '2_top': primaryNumber.slice(-2),
                    '2_bottom': secondaryNumber,
                    '3_bottom': threeDigitSets
                  };
                }
              } else if (lottery_type === 'lao' || lottery_type === 'hanoi') {
                primaryNumber = raw.primary_4_digit || null;
                if (primaryNumber && primaryNumber.length === 4) {
                  secondaryNumber = primaryNumber.slice(0, 2);
                  derivedAll = {
                    '4_set': primaryNumber,
                    '3_top': primaryNumber.slice(-3),
                    '2_top': primaryNumber.slice(-2),
                    '2_bottom': secondaryNumber
                  };
                }
              } else if (lottery_type === 'stock') {
                primaryNumber = raw.index_2_digit || null;
                secondaryNumber = raw.change_2_digit || null;
                if (primaryNumber && secondaryNumber) {
                  derivedAll = {
                    '2_top': primaryNumber,
                    '2_bottom': secondaryNumber
                  };
                }
              } else if (isMalayLotteryType(lottery_type)) {
                const clean4D = (v: unknown) => {
                  const d = String(v ?? '').replace(/\D/g, '');
                  return d.length === 4 ? d : '';
                };
                const p1 = clean4D(raw.prize_1 || raw['1st'] || raw.first);
                const p2 = clean4D(raw.prize_2 || raw['2nd'] || raw.second);
                const p3 = clean4D(raw.prize_3 || raw['3rd'] || raw.third);
                const specialList = (Array.isArray(raw.special) ? raw.special : [])
                  .map(clean4D)
                  .filter(Boolean)
                  .slice(0, 10);
                const consolationList = (Array.isArray(raw.consolation) ? raw.consolation : [])
                  .map(clean4D)
                  .filter(Boolean)
                  .slice(0, 10);

                if (p1 && p2 && p3) {
                  primaryNumber = p1;
                  secondaryNumber = p2;
                  derivedAll = {
                    prize_1: p1,
                    prize_2: p2,
                    prize_3: p3,
                    special: specialList,
                    consolation: consolationList,
                    '3_top': p1.slice(-3),
                    '2_top': p1.slice(-2),
                    '2_bottom': p2.slice(-2)
                  };
                }
              } else {
                // Fallback: legacy/unsupported lottery types - use AI response as-is
                derivedAll = raw;
                primaryNumber = raw['4_set'] || raw['6_top'] || null;
                secondaryNumber = raw['2_bottom'] || null;
              }

              if (Object.keys(derivedAll).length === 0) {
                throw new Error(`AI response missing required fields for lottery_type=${lottery_type}: ${JSON.stringify(raw)}`);
              }

              winNumbers = derivedAll;

              // Store to central_lottery_results
              const { error: insErr } = await supabase
                .from('central_lottery_results')
                .upsert({
                  lottery_type,
                  round_date,
                  session_number,
                  primary_number: primaryNumber,
                  secondary_number: secondaryNumber,
                  three_digit_sets: threeDigitSets,
                  win_number_3_top: derivedAll['3_top'] || null,
                  win_number_2_bottom: derivedAll['2_bottom'] || null,
                  win_number_3_tod: derivedAll['3_top'] || null,
                  win_number_all: derivedAll,
                  is_verified: true,
                  updated_at: new Date().toISOString()
                }, {
                  onConflict: 'lottery_type,round_date,session_number'
                });

              if (insErr) {
                debugLogs.push(`Failed to save to central_lottery_results: ${JSON.stringify(insErr)}`);
                throw new Error(`Failed to save to central_lottery_results: ${insErr.message || JSON.stringify(insErr)}`);
              }
              debugLogs.push("Successfully saved to central_lottery_results");

              // Update job status to 'success'
              await supabase
                .from('central_ai_search_jobs')
                .update({
                  status: 'success',
                  updated_at: new Date().toISOString()
                })
                .eq('lottery_type', lottery_type)
                .eq('round_date', round_date);

              // Save/increment central_lottery_sources
              if (sourceUrlUsed && sourceUrlUsed.startsWith('http')) {
                const domainUrl = new URL(sourceUrlUsed).origin;
                const { data: existingSource } = await supabase
                  .from('central_lottery_sources')
                  .select('id, success_count')
                  .eq('lottery_type', lottery_type)
                  .eq('source_url', domainUrl)
                  .maybeSingle();

                if (existingSource) {
                  await supabase
                    .from('central_lottery_sources')
                    .update({
                      success_count: (existingSource.success_count || 0) + 1,
                      last_success_at: new Date().toISOString()
                    })
                    .eq('id', existingSource.id);
                } else {
                  await supabase
                    .from('central_lottery_sources')
                    .insert({
                      lottery_type,
                      source_url: domainUrl,
                      success_count: 1,
                      last_success_at: new Date().toISOString()
                    });
                }
              }
            } else {
              // Update job status to 'failed'
              await supabase
                .from('central_ai_search_jobs')
                .update({
                  status: 'failed',
                  updated_at: new Date().toISOString()
                })
                .eq('lottery_type', lottery_type)
                .eq('round_date', round_date);

              console.log(`AI search failed to find results for ${lottery_type} on ${round_date}`);
              
              // If retry limit reached, notify superadmins
              if (retryCount + 1 >= maxRetries) {
                const { data: adminGroups } = await supabase
                  .from('line_groups')
                  .select('line_group_id')
                  .eq('notify_admin_alerts', true);

                if (adminGroups && adminGroups.length > 0) {
                  const alertText = `⚠️ [System Alert] AI Crawler ไม่สามารถค้นหาผลรางวัลได้ครบตามจำนวนรอบสูงสุด:\n` +
                    `หวย: ${lottery_type}\n` +
                    `งวดวันที่: ${round_date}\n` +
                    `กรุณาบันทึกผลรางวัลเข้าระบบด้วยตนเองค่ะ`;
                  for (const ag of adminGroups) {
                    if (ag.line_group_id) {
                      await sendLinePush(ag.line_group_id, alertText);
                    }
                  }
                }
              }
              continue;
            }
          }
        }

          // If we successfully got winNumbers, import to all matching dealer rounds
          if (winNumbers) {
            const { data: dealerRounds } = await supabase
              .from('lottery_rounds')
              .select('*')
              .eq('lottery_type', lottery_type)
              .eq('round_date', round_date)
              .eq('status', 'closed')
              .eq('is_result_announced', false);

            for (const dr of (dealerRounds || [])) {
              let autoImportEnabled = false;
              let resultNotifyGroupId = null;
              let notifyResultEnabled = false;
              let job: any = null;

              if (dr.created_by_job_id) {
                const { data: jobData } = await supabase
                  .from('dealer_automation_jobs')
                  .select('*')
                  .eq('id', dr.created_by_job_id)
                  .maybeSingle();
                if (jobData && jobData.is_active) {
                  job = jobData;
                  autoImportEnabled = jobData.auto_import_result_enabled;
                  resultNotifyGroupId = jobData.result_notify_group_id;
                  notifyResultEnabled = jobData.notify_result_enabled;
                }
              } else {
                const { data: tmpl } = await supabase
                  .from('dealer_lottery_templates')
                  .select('auto_import_result_enabled')
                  .eq('dealer_id', dr.dealer_id)
                  .eq('lottery_type', lottery_type)
                  .maybeSingle();
                autoImportEnabled = tmpl?.auto_import_result_enabled || false;
              }

              if (autoImportEnabled) {
                // Update round
                await supabase
                  .from('lottery_rounds')
                  .update({
                    winning_numbers: winNumbers,
                    is_result_announced: true,
                    status: 'announced'
                  })
                  .eq('id', dr.id);

                // Run calculate winners RPC
                const winnerRpcName = isMalayLotteryType(lottery_type) ? 'calculate_malay_round_winners' : 'calculate_round_winners';
                await supabase.rpc(winnerRpcName, { p_round_id: dr.id });

                // Deduct billing based on subscription package
                try {
                  const { data: dealerSubs } = await supabase
                    .from('dealer_subscriptions')
                    .select('billing_model, subscription_packages(billing_model, profit_percentage_rate)')
                    .eq('dealer_id', dr.dealer_id)
                    .in('status', ['active', 'trial'])
                    .order('created_at', { ascending: false })
                    .limit(1);
                  
                  const dealerSub = dealerSubs?.[0];
                  const billingModel = dealerSub?.subscription_packages?.billing_model || dealerSub?.billing_model;

                  if (billingModel === 'profit_percentage') {
                    const previousPending = dr.charged_credit_amount || 0;
                    await deductProfitBasedCreditDeno(dr.dealer_id, dr.id, previousPending);
                  } else {
                    const previouslyCharged = dr.charged_credit_amount || 0;
                    await deductAdditionalCreditForRoundDeno(dr.dealer_id, dr.id, previouslyCharged);
                  }
                } catch (billingErr) {
                  console.error('Billing deduction calculation failed in crawler:', billingErr);
                }

                // Fetch target announcement LINE groups
                let resultGroups = [];
                if (job) {
                  if (resultNotifyGroupId) {
                    const { data: specificGroup } = await supabase
                      .from('line_groups')
                      .select('line_group_id')
                      .eq('id', resultNotifyGroupId)
                      .eq('is_active', true)
                      .maybeSingle();
                    if (specificGroup) {
                      resultGroups.push(specificGroup);
                    }
                  }
                } else {
                  // Fallback: Notify all groups matching notify_lottery_results = true
                  const { data: fallbackGroups } = await supabase
                    .from('line_groups')
                    .select('line_group_id')
                    .eq('dealer_id', dr.dealer_id)
                    .eq('notify_lottery_results', true);
                  if (fallbackGroups) {
                    resultGroups = fallbackGroups;
                  }
                }

                // Send Summary Flex Message to target LINE groups
                if (resultGroups && resultGroups.length > 0) {
                  try {
                    // Update dr properties locally so helper gets correct results status and winning numbers
                    dr.winning_numbers = winNumbers;
                    dr.is_result_announced = true;
                    dr.status = 'announced';

                    const { flexMessage } = await generateRoundSummaryFlex(dr, false);
                    for (const rg of resultGroups) {
                      if (rg.line_group_id) {
                        await sendLinePush(rg.line_group_id, flexMessage);
                      }
                    }
                  } catch (notifyErr) {
                    console.error("Failed to send auto-announcement result summary to groups:", notifyErr);
                  }
                }

                // Notify individual member results (Flex Carousels)
                if (job && notifyResultEnabled) {
                  try {
                    const notifyResultGroupId = job.notify_result_group_id || null;
                    await sendMemberResultAnnouncements(dr.id, dr.dealer_id, notifyResultGroupId);
                  } catch (notifyErr) {
                    console.error("Failed sendMemberResultAnnouncements in crawler:", notifyErr);
                  }
                }

                // Update job announced timestamp
                if (dr.created_by_job_id) {
                  await supabase
                    .from('dealer_automation_jobs')
                    .update({ last_announced_at: new Date().toISOString() })
                    .eq('id', dr.created_by_job_id);
                }
              }
            }

            crawlResults.push({ lottery_type, round_date, status: 'success', source: sourceUrlUsed });
          } else {
            debugLogs.push("AI search returned parsed.found = false");
            crawlResults.push({ lottery_type, round_date, status: 'failed', reason: 'AI ค้นหาเสร็จสิ้น แต่ไม่พบเลขรางวัลบนเว็บไซต์' });
          }

        } catch (itemErr: any) {
          debugLogs.push(`Exception caught inside loop: ${itemErr.message || JSON.stringify(itemErr)}`);
          console.error(`Error crawling ${lottery_type} on ${round_date}:`, itemErr);
          crawlResults.push({ lottery_type, round_date, status: 'error', error: itemErr.message });
          
          // Reset job status to failed so it can retry
          await supabase
            .from('central_ai_search_jobs')
            .update({
              status: 'failed',
              updated_at: new Date().toISOString()
            })
            .eq('lottery_type', lottery_type)
            .eq('round_date', round_date);
        }
      }

      return new Response(JSON.stringify({ success: true, crawlResults, debugLogs }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 200
      })
    }

    if (isApiCall) {
      const authHeader = req.headers.get('Authorization') || ''
      const token = authHeader.replace('Bearer ', '')
      if (!token) {
        return new Response(JSON.stringify({ error: 'Unauthorized: missing authorization header' }), {
          status: 401,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        })
      }

      // Verify the user token using Supabase auth
      const { data: { user }, error: authError } = await supabase.auth.getUser(token)
      if (authError || !user) {
        return new Response(JSON.stringify({ error: 'Unauthorized: invalid token' }), {
          status: 401,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        })
      }

      const dealerId = user.id
      // Fetch active groups for this dealer
      const { data: groups, error: groupsErr } = await supabase
        .from('line_groups')
        .select('id, line_group_id')
        .eq('dealer_id', dealerId)
        .eq('is_active', true)

      if (groupsErr) {
        return new Response(JSON.stringify({ error: groupsErr.message }), {
          status: 500,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        })
      }

      const updatedGroups = []
      for (const g of (groups || [])) {
        if (g.line_group_id.startsWith('C')) {
          const name = await fetchGroupName(g.line_group_id)
          if (name) {
            await supabase
              .from('line_groups')
              .update({ group_name: name })
              .eq('id', g.id)
            updatedGroups.push({ id: g.id, group_name: name })
          }
        }
      }

      return new Response(JSON.stringify({ success: true, updated: updatedGroups }), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      })
    }

    // Otherwise it is the LINE webhook
    const signature = req.headers.get('x-line-signature') || ''

    let payload: any;
    let events: any[] = [];

    if (isProcessingQueue) {
      payload = payloadToProcess;
      events = payload?.events || [];
    } else {
      // Verify LINE Webhook signature
      if (LINE_CHANNEL_SECRET) {
        const isValid = await verifySignature(bodyText, signature, LINE_CHANNEL_SECRET)

        if (!isValid) {
          console.warn("Invalid signature detected");
          return new Response('Invalid signature', { status: 401 })
        }
      } else {
        console.warn("LINE_CHANNEL_SECRET not set, signature verification skipped.");
      }

      let parsedBody: any = null;
      try {
        parsedBody = JSON.parse(bodyText);
      } catch (_) {}

      const incomingEvents = parsedBody?.events || [];
      const hasImageEvent = incomingEvents.some((ev: any) => ev.type === 'message' && ev.message?.type === 'image');
      const hasFastPathTextEvent = incomingEvents.some((ev: any) => {
        if (ev.type !== 'message' || ev.message?.type !== 'text') return false;
        const txt = (ev.message?.text || '').trim();
        return txt.startsWith('/') || txt.startsWith('#') || /\d/.test(txt) ||
          txt.startsWith('/สรุปตีออก') || txt.startsWith('/โพยตีออกถูก') ||
          txt.startsWith('/โพยตีออก ถูก') || txt.startsWith('/โพยตีออก');
      });

      if (hasImageEvent || hasFastPathTextEvent) {
        // --- FAST-PATH FOR IMAGE (SLIPS) AND BET/COMMAND MESSAGES ---
        // Processing directly preserves the replyToken fresh so reply succeeds immediately without queue lag!
        console.log(`[FAST-PATH] Detected fast-path event (image=${hasImageEvent}, text=${hasFastPathTextEvent}), processing synchronously`);
        payload = parsedBody;
        events = incomingEvents;

        // Still record in line_webhook_queue for tracking/audit
        try {
          const { data: qItem } = await supabase
            .from('line_webhook_queue')
            .insert({
              payload: parsedBody,
              status: 'processing'
            })
            .select('id')
            .maybeSingle();

          if (qItem?.id) {
            currentQueueId = qItem.id;
          }
        } catch (queueErr) {
          console.error("Failed to log fast-path event to line_webhook_queue:", queueErr);
        }
      } else {
        // --- ENQUEUE WEBHOOK IN BACKGROUND QUEUE FOR REGULAR/TEXT EVENTS ---
        const { data: qItem, error: qErr } = await supabase
          .from('line_webhook_queue')
          .insert({
            payload: parsedBody || JSON.parse(bodyText),
            status: 'pending'
          })
          .select('id')
          .maybeSingle();

        if (qErr) {
          console.error("Failed to enqueue webhook payload, falling back to synchronous execution:", qErr);
          // Fallback: continue processing synchronously
          payload = parsedBody || JSON.parse(bodyText);
          events = payload?.events || [];
        } else {
          // Enqueue succeeded. Return HTTP 200 OK immediately to LINE!
          return new Response(JSON.stringify({ success: true, queued: true, id: qItem?.id }), {
            headers: { ...corsHeaders, 'Content-Type': 'application/json' },
            status: 200
          });
        }
      }
    }

    for (const event of events) {
      const replyToken = event.replyToken
      // memberLeft and leave events do not have a replyToken
      if (!replyToken && event.type !== 'memberLeft' && event.type !== 'leave') {
        continue
      }

      try {
        const userId = event.source?.userId || ''
        const groupId = event.source?.groupId || event.source?.roomId || userId
        const sourceType = event.source?.type || 'user'

        console.log(`[LINE BOT EVENT] type: ${event.type}, userId: ${userId}, groupId: ${groupId}, text: ${event.message?.text || ''}`);

      // Automatically upsert group member details in the background if event comes from a group or room
      if (userId && (groupId.startsWith('C') || groupId.startsWith('R'))) {
        upsertGroupMember(groupId, userId, sourceType).catch(err => {
          console.error("Failed to upsert group member in background:", err);
        });
      }

      // Check if group is muted (disable_replies = true)
      if (groupId && (groupId.startsWith('C') || groupId.startsWith('R'))) {
        const { data: currentGroup } = await supabase
          .from('line_groups')
          .select('disable_replies')
          .eq('line_group_id', groupId)
          .eq('is_active', true)
          .maybeSingle();

        if (currentGroup && currentGroup.disable_replies) {
          console.log(`[LINE BOT SILENT] Group ${groupId} has disable_replies = true. Aborting event handling.`);
          continue;
        }
      }

      // Handle Group/Room Join
      if (event.type === 'join') {
        const welcomeText = `สวัสดีค่ะ! ยินดีต้อนรับสู่ระบบ LINE Bot รับโพยหวย Big Lotto 🤖\n\nกรุณาพิมพ์:\n/bind [รหัสผูกกลุ่ม]\n\nเพื่อเชื่อมโยงกลุ่มแชทนี้เข้ากับระบบเจ้ามือหลักของท่านค่ะ`;
        await sendLineReply(replyToken, welcomeText);
        continue;
      }

      // Handle Member Joined Group/Room
      if (event.type === 'memberJoined') {
        const joinedMembers = event.joined?.members || [];
        if (joinedMembers.length === 0) continue;

        // Fetch group link information to check dealer & binding mode
        const { data: groupLink } = await supabase
          .from('line_groups')
          .select('dealer_id, group_name, disable_auto_register, group_binding_mode, primary_profile_id')
          .eq('line_group_id', groupId)
          .eq('is_active', true)
          .maybeSingle();

        if (!groupLink) {
          // If this group is not bound to a dealer, ignore
          continue;
        }

        const dealerId = groupLink.dealer_id;
        const disableAutoRegister = groupLink.disable_auto_register === true;
        const isSinglePrimary = isSinglePrimaryGroup(groupLink);
        const welcomePayloads: Array<string | Record<string, any>> = [];
        let lastChoiceIndex = -1;
        let lastChoiceQuickReply: Record<string, any> | null = null;

        let groupPrimaryProfile: { id: string; full_name?: string | null; member_code?: string | null } | null = null;
        if (isSinglePrimary && groupLink.primary_profile_id) {
          const { data: primaryProf } = await supabase
            .from('profiles')
            .select('id, full_name, member_code')
            .eq('id', groupLink.primary_profile_id)
            .maybeSingle();
          groupPrimaryProfile = primaryProf || null;
        }

        for (const member of joinedMembers) {
          const mUserId = member.userId;
          if (!mUserId) continue;

          // 1. Fetch LINE display name
          const userProfile = await fetchLineUserProfile(groupId, mUserId, event.source?.type || 'group');
          const displayName = userProfile?.displayName || 'คุณสมาชิกใหม่';

          // Branch A: single_primary group mode
          if (isSinglePrimary) {
            const { data: existingProfile } = await supabase
              .from('profiles')
              .select('id, full_name, member_code')
              .eq('line_user_id', mUserId)
              .maybeSingle();

            if (groupLink.primary_profile_id && groupPrimaryProfile) {
              // Group already has a primary account
              if (existingProfile?.id === groupLink.primary_profile_id) {
                if (existingProfile.id !== dealerId) {
                  const { data: existingMembership } = await supabase
                    .from('user_dealer_memberships')
                    .select('id')
                    .eq('user_id', existingProfile.id)
                    .eq('dealer_id', dealerId)
                    .maybeSingle();
                  if (!existingMembership && !disableAutoRegister) {
                    await supabase.from('user_dealer_memberships').insert({
                      user_id: existingProfile.id,
                      dealer_id: dealerId,
                      status: 'active',
                    });
                  }
                }
                welcomePayloads.push(
                  buildExistingMemberWelcomeMessage({
                    fullName: existingProfile.full_name,
                    memberCode: existingProfile.member_code,
                    targetUid: mUserId,
                  })
                );
                upsertGroupMember(groupId, mUserId, event.source?.type || 'group', displayName, existingProfile.id).catch(err => {
                  console.error(`Error background upserting primary member ${mUserId} in group ${groupId}:`, err);
                });
                continue;
              }

              // Anyone else (new user or primary owner A from another group) automatically becomes a per-group assistant
              const hasOwnPrimaryProfile = Boolean(existingProfile?.id);
              const assistantDisplayName = existingProfile?.full_name || displayName;

              const { data: existingGroupAsst } = await supabase
                .from('line_group_assistants')
                .select('id, can_view_summary, is_active')
                .eq('line_group_id', groupId)
                .eq('line_user_id', mUserId)
                .maybeSingle();

              if (existingGroupAsst) {
                await supabase
                  .from('line_group_assistants')
                  .update({
                    assistant_name: assistantDisplayName,
                    source_profile_id: existingProfile?.id || null,
                    is_active: true,
                    updated_at: new Date().toISOString(),
                  })
                  .eq('id', existingGroupAsst.id);
              } else {
                await supabase
                  .from('line_group_assistants')
                  .insert({
                    line_group_id: groupId,
                    dealer_id: dealerId,
                    line_user_id: mUserId,
                    assistant_name: assistantDisplayName,
                    source_profile_id: existingProfile?.id || null,
                    can_view_summary: false,
                    is_active: true,
                  });
              }

              welcomePayloads.push(
                buildSinglePrimaryAutoAssistantWelcomeMessage({
                  assistantName: assistantDisplayName,
                  targetUid: mUserId,
                  primaryName: groupPrimaryProfile.full_name || 'บัญชีหลัก',
                  primaryCode: groupPrimaryProfile.member_code,
                  hasOwnPrimaryProfile,
                })
              );

              upsertGroupMember(
                groupId,
                mUserId,
                event.source?.type || 'group',
                displayName,
                existingProfile?.id || null
              ).catch(err => {
                console.error(`Error background upserting auto-assistant ${mUserId} in group ${groupId}:`, err);
              });
              continue;
            }

            // Single-primary group WITHOUT primary_profile_id yet
            if (existingProfile) {
              const { data: existingMembership } = await supabase
                .from('user_dealer_memberships')
                .select('id')
                .eq('user_id', existingProfile.id)
                .eq('dealer_id', dealerId)
                .maybeSingle();
              if (!existingMembership && !disableAutoRegister) {
                await supabase.from('user_dealer_memberships').insert({
                  user_id: existingProfile.id,
                  dealer_id: dealerId,
                  status: 'active',
                });
              }
              welcomePayloads.push(
                `${buildExistingMemberWelcomeMessage({
                  fullName: existingProfile.full_name,
                  memberCode: existingProfile.member_code,
                  targetUid: mUserId,
                })}\n\nℹ️ กลุ่มนี้ยังไม่ได้ตั้งบัญชีหลัก (ผู้ดูแลสามารถเลือกบัญชีหลักได้ที่หน้าตั้งค่า LINE Bot ค่ะ)`
              );
              upsertGroupMember(groupId, mUserId, event.source?.type || 'group', displayName, existingProfile.id).catch(err => {
                console.error(`Error background upserting member ${mUserId} in group ${groupId}:`, err);
              });
              continue;
            }

            if (!disableAutoRegister) {
              const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
              const { error: stateErr } = await supabase
                .from('line_group_onboarding_states')
                .upsert({
                  line_group_id: groupId,
                  dealer_id: dealerId,
                  target_line_user_id: mUserId,
                  display_name: displayName,
                  step: 'awaiting_email',
                  status: 'pending',
                  disable_auto_register: false,
                  initiated_by_line_user_id: mUserId,
                  expires_at: expiresAt,
                  updated_at: new Date().toISOString()
                }, { onConflict: 'line_group_id,target_line_user_id' });

              if (stateErr) {
                console.error(`Error upserting single-primary email onboarding for ${mUserId}:`, stateErr);
              }

              const emailMsg = buildSinglePrimaryNeedEmailMessage({
                displayName,
                targetUid: mUserId,
              });
              lastChoiceIndex = welcomePayloads.length;
              lastChoiceQuickReply = emailMsg.quickReply;
              const { quickReply: _qr, ...emailMsgBody } = emailMsg;
              welcomePayloads.push(emailMsgBody);
            } else {
              welcomePayloads.push(
                `ยินดีต้อนรับคุณ ${displayName} เข้าสู่กลุ่มค่ะ 🎉\n(LINE UID: ${mUserId})\nℹ️ กรุณาแจ้งเจ้ามือ/ผู้ดูแลตั้งค่าบัญชีหลักของกลุ่มในหน้าตั้งค่า LINE Bot ค่ะ`
              );
            }

            upsertGroupMember(groupId, mUserId, event.source?.type || 'group', displayName, null).catch(err => {
              console.error(`Error background upserting unbound member ${mUserId} in group ${groupId}:`, err);
            });
            continue;
          }

          // Branch B: Legacy multi_member group mode
          // 1.5 Check if pre-bound as a key-in assistant for this dealer
          const { data: assistantLink } = await supabase
            .from('member_line_assistants')
            .select('id, profile_id, assistant_name, profiles:profile_id(id, full_name, member_code)')
            .eq('dealer_id', dealerId)
            .eq('line_user_id', mUserId)
            .eq('is_active', true)
            .maybeSingle();

          if (assistantLink && assistantLink.profile_id) {
            const primaryInfo = assistantLink.profiles as any;
            const primaryName = primaryInfo?.full_name || 'บัญชีหลัก';
            welcomePayloads.push(
              buildAssistantWelcomeMessage({
                assistantName: assistantLink.assistant_name || displayName,
                targetUid: mUserId,
                primaryName,
                primaryCode: primaryInfo?.member_code,
              })
            );
            upsertGroupMember(groupId, mUserId, event.source?.type || 'group', displayName, assistantLink.profile_id).catch(err => {
              console.error(`Error background upserting joined assistant ${mUserId} in group ${groupId}:`, err);
            });
            continue;
          }

          // 2. Check if profile exists
          const { data: existingProfile } = await supabase
            .from('profiles')
            .select('id, full_name, member_code')
            .eq('line_user_id', mUserId)
            .maybeSingle();

          let targetProfileId: string | null = null;

          if (existingProfile) {
            targetProfileId = existingProfile.id;
            // Check/insert membership
            const { data: existingMembership } = await supabase
              .from('user_dealer_memberships')
              .select('id')
              .eq('user_id', existingProfile.id)
              .eq('dealer_id', dealerId)
              .maybeSingle();

            if (!existingMembership && !disableAutoRegister) {
              await supabase
                .from('user_dealer_memberships')
                .insert({
                  user_id: existingProfile.id,
                  dealer_id: dealerId,
                  status: 'active'
                });
            }
            welcomePayloads.push(
              buildExistingMemberWelcomeMessage({
                fullName: existingProfile.full_name,
                memberCode: existingProfile.member_code,
                targetUid: mUserId,
              })
            );
          } else {
            // Unbound LINE UID: record interactive onboarding state and send Flex + Quick Reply card
            const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
            const { error: stateErr } = await supabase
              .from('line_group_onboarding_states')
              .upsert({
                line_group_id: groupId,
                dealer_id: dealerId,
                target_line_user_id: mUserId,
                display_name: displayName,
                step: 'pending_choice',
                status: 'pending',
                disable_auto_register: disableAutoRegister,
                initiated_by_line_user_id: null,
                expires_at: expiresAt,
                updated_at: new Date().toISOString()
              }, { onConflict: 'line_group_id,target_line_user_id' });

            if (stateErr) {
              console.error(`Error upserting onboarding state for ${mUserId}:`, stateErr);
            }

            const choiceCard = buildOnboardingChoiceMessage({
              displayName,
              targetUid: mUserId,
              disableAutoRegister,
              attachQuickReply: false,
            });
            lastChoiceIndex = welcomePayloads.length;
            lastChoiceQuickReply = buildOnboardingChoiceMessage({
              displayName,
              targetUid: mUserId,
              disableAutoRegister,
              attachQuickReply: true,
            }).quickReply;
            welcomePayloads.push(choiceCard);
          }

          // 3. Upsert into line_group_members in the background
          upsertGroupMember(groupId, mUserId, event.source?.type || 'group', displayName, targetProfileId).catch(err => {
            console.error(`Error background upserting joined member ${mUserId} in group ${groupId}:`, err);
          });
        }

        if (welcomePayloads.length > 0) {
          // Attach Quick Reply to the last message in the reply batch (LINE API puts quickReply on the final message)
          if (lastChoiceQuickReply && welcomePayloads.length > 0) {
            const lastIdx = welcomePayloads.length - 1;
            const lastItem = welcomePayloads[lastIdx];
            if (typeof lastItem === 'string') {
              welcomePayloads[lastIdx] = { type: 'text', text: lastItem, quickReply: lastChoiceQuickReply };
            } else if (lastIdx === lastChoiceIndex) {
              welcomePayloads[lastIdx] = { ...lastItem, quickReply: lastChoiceQuickReply };
            } else {
              welcomePayloads[lastIdx] = { ...lastItem, quickReply: lastChoiceQuickReply };
            }
          }
          await sendLineReply(replyToken, welcomePayloads);
        }
        continue;
      }

      // Handle Member Left Group/Room
      if (event.type === 'memberLeft') {
        const leftMembers = event.left?.members || [];
        if (leftMembers.length === 0) continue;

        for (const member of leftMembers) {
          const mUserId = member.userId;
          if (!mUserId) continue;

          // Cancel any pending onboarding state for the departed member
          await supabase
            .from('line_group_onboarding_states')
            .update({ status: 'cancelled', updated_at: new Date().toISOString() })
            .eq('line_group_id', groupId)
            .eq('target_line_user_id', mUserId)
            .eq('status', 'pending');

          // Delete from line_group_members
          const { error: deleteErr } = await supabase
            .from('line_group_members')
            .delete()
            .eq('line_group_id', groupId)
            .eq('line_user_id', mUserId);

          if (deleteErr) {
            console.error(`Error deleting left member ${mUserId} from group ${groupId}:`, deleteErr);
          } else {
            console.log(`Successfully deleted left member ${mUserId} from group ${groupId}`);
          }
        }
        continue;
      }

      // Handle Bot Leaving Group/Room (kicked or manually left)
        if (event.type === 'leave') {
        console.log(`Bot left group/room: ${groupId}`);
        // 1. Deactivate the group link in line_groups
        await supabase
          .from('line_groups')
          .update({ is_active: false, updated_at: new Date().toISOString() })
          .eq('line_group_id', groupId);

        // 2. Remove all members of this group from line_group_members
        await supabase
          .from('line_group_members')
          .delete()
          .eq('line_group_id', groupId);

        continue;
      }

      // Handle Postback Actions (e.g. Onboarding Quick Reply / Flex buttons)
      if (event.type === 'postback') {
        const obPostback = parseOnboardingPostback(event.postback?.data);
        if (obPostback && groupId && userId) {
          const { data: groupLink } = await supabase
            .from('line_groups')
            .select('dealer_id, disable_auto_register')
            .eq('line_group_id', groupId)
            .eq('is_active', true)
            .maybeSingle();

          if (!groupLink) continue;

          const { data: stateRow } = await supabase
            .from('line_group_onboarding_states')
            .select('*')
            .eq('line_group_id', groupId)
            .eq('target_line_user_id', obPostback.targetUid)
            .eq('status', 'pending')
            .maybeSingle();

          if (!stateRow || (stateRow.expires_at && new Date(stateRow.expires_at) <= new Date())) {
            await sendLineReply(replyToken, `ℹ️ รายการลงทะเบียนนี้ดำเนินการเสร็จแล้วหรือหมดเวลาแล้วค่ะ`);
            continue;
          }

          let isStaff = false;
          if (userId !== obPostback.targetUid) {
            const [{ data: actorProfile }, { data: actorMgr }] = await Promise.all([
              supabase
                .from('profiles')
                .select('id, role')
                .eq('line_user_id', userId)
                .eq('is_active', true)
                .maybeSingle(),
              supabase
                .from('line_managers')
                .select('id')
                .eq('dealer_id', groupLink.dealer_id)
                .eq('line_user_id', userId)
                .eq('is_active', true)
                .maybeSingle(),
            ]);
            isStaff = checkLayoffAuthorization(actorProfile, groupLink.dealer_id, !!actorMgr);
          }

          if (!canActorActOnOnboarding(userId, obPostback.targetUid, isStaff)) {
            await sendLineReply(
              replyToken,
              `⚠️ ปุ่มนี้สำหรับคุณ ${stateRow.display_name} หรือเจ้ามือ/แอดมินในกลุ่มเท่านั้นค่ะ`
            );
            continue;
          }

          await handleOnboardingAction({
            action: obPostback.action,
            stateRow: stateRow as OnboardingStateRecord,
            actorUid: userId,
            replyToken,
            disableAutoRegister: groupLink.disable_auto_register === true,
          });
        }
        continue;
      }

        // Handle Image Message (Automated Bank Slip Verification)
        if (event.type === 'message' && event.message?.type === 'image') {
          const msgId = event.message?.id;
          if (msgId && replyToken) {
            const slipDiag = await handleLineSlipMessage({
              groupId,
              userId,
              messageId: msgId,
              replyToken
            });
            if (slipDiag) {
              debugInfo = slipDiag;
              console.log(slipDiag);
            }
          }
          continue;
        }

        // Handle Text Message
        if (event.type === 'message' && event.message?.type === 'text') {
          const text = event.message.text.trim();

          // ".." (double-dot) prefix = conversation mode.
          // Messages starting with ".." are meant for human-to-human chat in the group.
          // The bot should stay silent and not process them as commands or bets (works for everyone).
          if (isConversationMessage(text)) {
            console.log(`[LINE BOT CHAT] Ignoring conversation message from ${userId}: "${text.slice(0, 50)}..."`);
            continue;
          }
          
          if (text === 'ยกเลิกตีออก') {
            await sendLineReply(replyToken, `🚫 ยกเลิกการตีออกเรียบร้อยแล้วค่ะ`);
            continue;
          }
          
          // Normalize poy commands aliases
          let normText = text;
          if (text.startsWith('/') && (text.includes('โพย') || text.includes('bill'))) {
            normText = text
              .replace(/^\/(?:ปิดโพย|ปิด\s+โพย)/, '/โพยปิด')
              .replace(/^\/(?:เปิดโพย|เปิด\s+โพย)/, '/โพยเปิด')
              .replace(/^\/โพย\s+/, '/โพย');
            normText = normText
              .replace(/^\/โพย(?:ปิดหมด|ปิด\s+หมด)/, '/โพยปิดหมด')
              .replace(/^\/โพย(?:เปิดหมด|เปิด\s+หมด)/, '/โพยเปิดหมด')
              .replace(/^\/โพย(?:ปกติ|ปกติ)/, '/โพยปกติ');
          }

          // Fetch group link details or private session
          let groupLink = null;
          let privateSession = null;
          const isPrivateChat = sourceType === 'user' || (!groupId.startsWith('C') && !groupId.startsWith('R'));

          if (!isPrivateChat) {
            const { data: gl } = await supabase
              .from('line_groups')
              .select('*')
              .eq('line_group_id', groupId)
              .eq('is_active', true)
              .maybeSingle();
            groupLink = gl;
          } else {
            const { data: ps } = await supabase
              .from('line_user_sessions')
              .select('*')
              .eq('line_user_id', userId)
              .maybeSingle();
            privateSession = ps;
          }

          let xSeparatorBehavior = 'auto';
          let hyphenSeparatorBehavior = 'equal';
          let threeDigitPermMode = 'literal';
          let asteriskSeparatorBehavior = 'revert';
          let dealerName = 'ไม่ระบุ';
          const activeDealerId = groupLink?.dealer_id || privateSession?.dealer_id;

          if (activeDealerId) {
            const { data: dealerProfile } = await supabase
              .from('profiles')
              .select('x_separator_behavior, hyphen_separator_behavior, three_digit_perm_mode, asterisk_separator_behavior, full_name')
              .eq('id', activeDealerId)
              .maybeSingle();
            if (dealerProfile) {
              if (dealerProfile.x_separator_behavior) {
                xSeparatorBehavior = dealerProfile.x_separator_behavior;
              }
              if (dealerProfile.hyphen_separator_behavior) {
                hyphenSeparatorBehavior = dealerProfile.hyphen_separator_behavior;
              }
              if (dealerProfile.three_digit_perm_mode) {
                threeDigitPermMode = dealerProfile.three_digit_perm_mode;
              }
              if (dealerProfile.asterisk_separator_behavior) {
                asteriskSeparatorBehavior = dealerProfile.asterisk_separator_behavior;
              }
              if (dealerProfile.full_name) {
                dealerName = dealerProfile.full_name;
              }
            }
          }

          // ─── PRIVATE CHAT COMMANDS: /ส่งเภา ───
          if (text.startsWith('/ส่งเภา ')) {
            if (!isPrivateChat) {
              await sendLineReply(replyToken, `⚠️ เพื่อความปลอดภัย กรุณาพิมพ์คำสั่งนี้ในแชทส่วนตัวกับบอท (1-on-1) เท่านั้นค่ะ`);
              continue;
            }

            const args = text.replace('/ส่งเภา ', '').trim();
            const parts = args.split('/');
            if (parts.length !== 2) {
              await sendLineReply(replyToken, `❌ รูปแบบคำสั่งไม่ถูกต้อง กรุณาใช้รูปแบบ:\n/ส่งเภา [รหัสเจ้ามือ]/[new]\nหรือ\n/ส่งเภา [รหัสเจ้ามือ]/[รหัสสมาชิก หรือ UUID]`);
              continue;
            }

            const dealerRef = parts[0].trim();
            const userRef = parts[1].trim();

            // 1. Resolve Dealer
            // Search by member_code or id (UUID)
            let dealerQuery = supabase.from('profiles').select('id, full_name').eq('role', 'dealer');
            
            // Check if dealerRef is a UUID or member_code
            const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(dealerRef);
            if (isUuid) {
              dealerQuery = dealerQuery.eq('id', dealerRef);
            } else {
              dealerQuery = dealerQuery.eq('member_code', dealerRef);
            }
            
            const { data: dealer, error: dealerErr } = await dealerQuery.maybeSingle();

            if (dealerErr || !dealer) {
              await sendLineReply(replyToken, `❌ ไม่พบข้อมูลเจ้ามือรหัส "${dealerRef}" กรุณาตรวจสอบรหัสเจ้ามืออีกครั้งค่ะ`);
              continue;
            }

            const dealerId = dealer.id;
            const dealerName = dealer.full_name || 'เจ้ามือ';

            // 2. Handle Case: new registration
            if (userRef.toLowerCase() === 'new') {
              // Check if profile with line_user_id = userId already exists
              let { data: existingProfile } = await supabase
                .from('profiles')
                .select('id, full_name')
                .eq('line_user_id', userId)
                .maybeSingle();

              let targetProfileId = existingProfile?.id || null;

              if (existingProfile) {
                // Check if they already have membership with this dealer
                const { data: existingMembership } = await supabase
                  .from('user_dealer_memberships')
                  .select('status')
                  .eq('user_id', existingProfile.id)
                  .eq('dealer_id', dealerId)
                  .maybeSingle();

                if (existingMembership) {
                  if (existingMembership.status === 'active') {
                    await sendLineReply(replyToken, `✅ คุณมีบัญชีผู้ใช้งาน "${existingProfile.full_name}" และได้รับการอนุมัติจากเจ้ามือ ${dealerName} แล้ว สามารถแทงหวยได้โดยตรงเลยค่ะ`);
                  } else if (existingMembership.status === 'pending') {
                    await sendLineReply(replyToken, `⏳ บัญชีของคุณอยู่ระหว่างรอเจ้ามือ ${dealerName} อนุมัติค่ะ`);
                  } else {
                    await sendLineReply(replyToken, `🚫 บัญชีของคุณถูกระงับการใช้งานโดยเจ้ามือ ${dealerName} ค่ะ`);
                  }
                  
                  // Still upsert the session for convenience
                  await supabase
                    .from('line_user_sessions')
                    .upsert({
                      line_user_id: userId,
                      dealer_id: dealerId,
                      target_user_id: existingProfile.id,
                      is_assistant: false,
                      updated_at: new Date().toISOString()
                    });
                  continue;
                }
              }

              // If no profile exists, create a new user profile
              if (!targetProfileId) {
                const displayName = (await fetchLineUserProfile(groupId, userId, sourceType))?.displayName || 'สมาชิก LINE';
                const dummyEmail = `line_${userId}@gmail.com`;

                // Check if auth user already exists with this email
                const { data: profileWithEmail } = await supabase
                  .from('profiles')
                  .select('id')
                  .eq('email', dummyEmail)
                  .maybeSingle();

                if (profileWithEmail) {
                  targetProfileId = profileWithEmail.id;
                  // Update profile with line_user_id
                  await supabase
                    .from('profiles')
                    .update({ line_user_id: userId, full_name: displayName })
                    .eq('id', targetProfileId);
                } else {
                  // Create auth user
                  const { data: authUser, error: authErr } = await supabase.auth.admin.createUser({
                    email: dummyEmail,
                    password: Math.random().toString(36).substring(2, 12),
                    email_confirm: true,
                    user_metadata: { full_name: displayName }
                  });

                  if (authErr || !authUser) {
                    console.error("Failed to create auth user:", authErr);
                    await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาดในการสร้างบัญชีระบบใหม่ กรุณาติดต่อแอดมินช่วยเหลือค่ะ`);
                    continue;
                  }

                  targetProfileId = authUser.user.id;
                  
                  // Update profile details
                  await supabase
                    .from('profiles')
                    .update({ line_user_id: userId, full_name: displayName })
                    .eq('id', targetProfileId);
                }
              }

              // Create pending membership
              const { error: memberErr } = await supabase
                .from('user_dealer_memberships')
                .insert({
                  user_id: targetProfileId,
                  dealer_id: dealerId,
                  status: 'pending'
                });

              if (memberErr) {
                console.error("Failed to create membership:", memberErr);
                await sendLineReply(replyToken, `❌ บัญชีถูกสร้างแล้ว แต่เกิดข้อผิดพลาดในการส่งคำขอสมาชิกไปยังเจ้ามือ กรุณาลองใหม่อีกครั้งค่ะ`);
                continue;
              }

              // Upsert line_user_sessions
              await supabase
                .from('line_user_sessions')
                .upsert({
                  line_user_id: userId,
                  dealer_id: dealerId,
                  target_user_id: targetProfileId,
                  is_assistant: false,
                  updated_at: new Date().toISOString()
                });

              await sendLineReply(replyToken, `⏳ บันทึกคำขอสมัครเข้าใช้งานกับเจ้ามือ ${dealerName} สำเร็จแล้วค่ะ กรุณารอเจ้ามืออนุมัติบัญชีของท่านในระบบก่อนเริ่มส่งโพยค่ะ`);
              continue;
            }

            // 3. Handle Case: Existing user (Assistant mapping)
            else {
              let userQuery = supabase.from('profiles').select('id, full_name').eq('role', 'user');
              const isUserUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userRef);
              if (isUserUuid) {
                userQuery = userQuery.eq('id', userRef);
              } else {
                userQuery = userQuery.eq('member_code', userRef);
              }

              const { data: targetUser, error: userErr } = await userQuery.maybeSingle();

              if (userErr || !targetUser) {
                await sendLineReply(replyToken, `❌ ไม่พบข้อมูลสมาชิกปลายทางรหัส "${userRef}" ในระบบ กรุณาตรวจสอบรหัสสมาชิกอีกครั้งค่ะ`);
                continue;
              }

              // Check if this target user has a membership with the dealer
              const { data: membership } = await supabase
                .from('user_dealer_memberships')
                .select('status')
                .eq('user_id', targetUser.id)
                .eq('dealer_id', dealerId)
                .maybeSingle();

              if (!membership && profile.id !== dealerId) {
                await sendLineReply(replyToken, `❌ บัญชีผู้ใช้งาน "${targetUser.full_name}" ไม่มีข้อมูลสิทธิ์สมาชิกกับเจ้ามือ ${dealerName} ค่ะ`);
                continue;
              }

              const displayName = (await fetchLineUserProfile(groupId, userId, sourceType))?.displayName || 'ผู้ส่ง LINE';

              // Upsert line_user_sessions as assistant
              await supabase
                .from('line_user_sessions')
                .upsert({
                  line_user_id: userId,
                  dealer_id: dealerId,
                  target_user_id: targetUser.id,
                  is_assistant: true,
                  assistant_name: displayName,
                  updated_at: new Date().toISOString()
                });

              await sendLineReply(replyToken, `✅ เชื่อมต่อเป็นผู้ส่งข้อมูลให้กับบัญชี คุณ ${targetUser.full_name} ของเจ้ามือ ${dealerName} เรียบร้อยแล้วค่ะ! ท่านสามารถพิมพ์ส่งโพยในแชทนี้ได้โดยตรง บอทจะบันทึกโน้ตชื่อท่านลงไปในทุกโพยโดยอัตโนมัติค่ะ`);
              continue;
            }
          }

          // ─── GENERAL GROUP/PRIVATE COMMAND: /หวย ───
          if (text.startsWith('/หวย')) {
            if (!groupLink && !privateSession) {
              continue;
            }

            const currentType = groupLink ? (groupLink.lottery_type || 'thai') : (privateSession.lottery_type || 'lao');
            const typeNames: Record<string, string> = {
              thai: 'หวยไทย',
              lao: 'หวยลาว',
              hanoi: 'หวยฮานอย',
              stock: 'หวยหุ้น',
              malay_magnum: 'หวยมาเลย์ Magnum',
              malay_toto: 'หวยมาเลย์ Toto',
              malay_damacai: 'หวยมาเลย์ Da Ma Cai',
              yeekee: 'หวยยี่กี',
              other: 'อื่นๆ'
            };

            if (text === '/หวย') {
              const currentName = typeNames[currentType] || currentType.toUpperCase();
              await sendLineReply(replyToken, `📊 ขณะนี้กำลังทำงานอยู่กับเภา ${dealerName} หวยประเภท: ${currentName}`);
              continue;
            }

            const targetTypeText = text.substring(4).trim().toLowerCase();
            const textToTypeMap: Record<string, string> = {
              'ไทย': 'thai', 'หวยไทย': 'thai', 'thai': 'thai',
              'ลาว': 'lao', 'หวยลาว': 'lao', 'lao': 'lao',
              'ฮานอย': 'hanoi', 'หวยฮานอย': 'hanoi', 'hanoi': 'hanoi',
              'หุ้น': 'stock', 'หวยหุ้น': 'stock', 'stock': 'stock',
              'มาเลย์': 'malay_magnum', 'หวยมาเลย์': 'malay_magnum', 'มาเลย์แม็กนั่ม': 'malay_magnum', 'แม็กนั่ม': 'malay_magnum', 'มาเลย์ magnum': 'malay_magnum', 'magnum': 'malay_magnum', 'magnum4d': 'malay_magnum', 'malay': 'malay_magnum', 'malay_magnum': 'malay_magnum',
              'มาเลย์โตโต้': 'malay_toto', 'โตโต้': 'malay_toto', 'มาเลย์ toto': 'malay_toto', 'toto': 'malay_toto', 'sportstoto': 'malay_toto', 'sports toto': 'malay_toto', 'malay_toto': 'malay_toto',
              'มาเลย์ดามาชัย': 'malay_damacai', 'ดามาชัย': 'malay_damacai', 'มาเลย์ damacai': 'malay_damacai', 'damacai': 'malay_damacai', 'da ma cai': 'malay_damacai', 'malay_damacai': 'malay_damacai',
              'ยี่กี': 'yeekee', 'หวยยี่กี': 'yeekee', 'ยี่กี่': 'yeekee', 'หวยยี่กี่': 'yeekee', 'yeekee': 'yeekee',
              'อื่นๆ': 'other', 'หวยอื่นๆ': 'other', 'other': 'other'
            };

            const targetType = textToTypeMap[targetTypeText];
            if (!targetType) {
              await sendLineReply(replyToken, `❌ ไม่พบประเภทหวยที่ระบุ กรุณาระบุ เช่น /หวยไทย, /หวยลาว, /หวยฮานอย, /หวยหุ้น, /หวยมาเลย์ (หรือ /หวยมาเลย์ magnum, /หวยมาเลย์ toto, /หวยมาเลย์ damacai)`);
              continue;
            }

            if (groupLink) {
              const { error: updateError } = await supabase
                .from('line_groups')
                .update({ lottery_type: targetType, updated_at: new Date().toISOString() })
                .eq('id', groupLink.id);

              if (updateError) {
                console.error('Error updating lottery type for line group:', updateError);
                await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาดในการเปลี่ยนประเภทหวย กรุณาลองใหม่อีกครั้ง หรือติดต่อผู้ดูแลระบบ`);
              } else {
                const newName = typeNames[targetType] || targetType.toUpperCase();
                await sendLineReply(replyToken, `🔄 เปลี่ยนประเภทหวยของกลุ่มนี้เป็น: ${newName} เรียบร้อยแล้ว`);
              }
            } else {
              const { error: updateError } = await supabase
                .from('line_user_sessions')
                .update({ lottery_type: targetType, updated_at: new Date().toISOString() })
                .eq('line_user_id', userId);

              if (updateError) {
                console.error('Error updating lottery type for line session:', updateError);
                await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาดในการเปลี่ยนประเภทหวย กรุณาลองใหม่อีกครั้ง หรือติดต่อผู้ดูแลระบบ`);
              } else {
                const newName = typeNames[targetType] || targetType.toUpperCase();
                await sendLineReply(replyToken, `🔄 เปลี่ยนประเภทหวยการส่งส่วนตัวของท่านเป็น: ${newName} เรียบร้อยแล้ว`);
              }
            }
            continue;
          }

          // ─── COMMAND: /สรุปตีออก และ /โพยตีออกถูก ───
          const layoffCmd = parseLayoffCommand(text) || parseLayoffCommand(normText);
          if (layoffCmd) {
            let listDealerId: string | null = null;
            let listLotteryType: string | null = null;
            let hasAccess = false;

            if (groupLink) {
              listDealerId = groupLink.dealer_id;
              listLotteryType = groupLink.lottery_type || 'thai';
              hasAccess = true;
            } else if (privateSession) {
              listDealerId = privateSession.dealer_id;
              listLotteryType = privateSession.lottery_type || 'thai';
              hasAccess = true;
            }

            if (!hasAccess || !listDealerId || !listLotteryType) {
              await sendLineReply(replyToken, `❌ กลุ่มนี้ยังไม่ได้ผูกกับเจ้ามือ หรือท่านยังไม่ได้เชื่อมต่อระบบส่งโพยส่วนตัวค่ะ`);
              continue;
            }

            // 1. Check authorization (Dealer, Admin, Superadmin, or Manager)
            let { data: senderProfile } = await supabase
              .from('profiles')
              .select('id, full_name, is_active, role')
              .eq('line_user_id', userId)
              .eq('is_active', true)
              .maybeSingle();

            if (privateSession && privateSession.is_assistant && privateSession.target_user_id) {
              const { data: targetProfile } = await supabase
                .from('profiles')
                .select('id, full_name, is_active, role')
                .eq('id', privateSession.target_user_id)
                .eq('is_active', true)
                .maybeSingle();
              if (targetProfile) {
                senderProfile = targetProfile;
              }
            }

            const targetDealerId = listDealerId;
            let isManagerSender = false;
            if (targetDealerId) {
              const { data: mgr } = await supabase
                .from('line_managers')
                .select('id')
                .eq('dealer_id', targetDealerId)
                .eq('line_user_id', userId)
                .eq('is_active', true)
                .maybeSingle();
              isManagerSender = !!mgr;
            }

            const isAuthorized = checkLayoffAuthorization(senderProfile, targetDealerId, isManagerSender);
            if (!isAuthorized) {
              await sendLineReply(replyToken, `❌ คำสั่งนี้ใช้ได้เฉพาะ เจ้ามือ / แอดมิน / ผู้จัดการ เท่านั้นค่ะ`);
              continue;
            }
            if (!isPrivateChat && !groupLink?.is_admin_group) {
              await sendLineReply(replyToken, ADMIN_GROUP_ONLY_MESSAGE);
              continue;
            }

            // 2. Discover latest announced round (is_result_announced = true)
            const { data: targetRounds } = await supabase
              .from('lottery_rounds')
              .select('*')
              .eq('dealer_id', listDealerId)
              .eq('lottery_type', listLotteryType)
              .eq('is_result_announced', true)
              .order('close_time', { ascending: false })
              .limit(1);

            const activeRound = targetRounds?.[0];
            if (!activeRound) {
              await sendLineReply(replyToken, `❌ หวยประเภท ${listLotteryType.toUpperCase()} ในขณะนี้ยังไม่มีงวดที่ประกาศผลรางวัลค่ะ`);
              continue;
            }

            // 3. Data fetching with pagination (Domain Rule #2)
            const { data: transfers, error: transferErr } = await fetchAllRows((from: number, to: number) =>
              supabase
                .from('bet_transfers')
                .select('*')
                .eq('round_id', activeRound.id)
                .order('created_at', { ascending: false })
                .range(from, to)
            );

            if (transferErr) {
              console.error("Error fetching bet_transfers for layoff command:", transferErr);
            }

            const { data: upstreamConnections, error: connErr } = await supabase
              .from('dealer_upstream_connections')
              .select(`
                *,
                upstream_profile:upstream_dealer_id(id, full_name, email, phone, member_code)
              `)
              .eq('dealer_id', listDealerId);

            if (connErr) {
              console.error("Error fetching dealer_upstream_connections for layoff command:", connErr);
            }

            // 4. Calculations
            const setPrice = activeRound.set_prices?.['4_top'] || 120;
            const setPrizes = activeRound.set_prices;
            const { overallTotals, sortedDealers } = calculateLayoffSummaries(
              transfers || [],
              upstreamConnections || [],
              activeRound.winning_numbers,
              activeRound.lottery_type,
              setPrice,
              setPrizes
            );

            const closeDateYMD = getRoundCloseDate(activeRound);
            const formattedRoundDate = formatToThaiBudDate(closeDateYMD);
            const lotteryName = LOTTERY_TYPE_NAMES[activeRound.lottery_type] || activeRound.lottery_name || activeRound.lottery_type.toUpperCase();
            const winningResultStr = formatWinningNumbersForDisplay(activeRound.winning_numbers, activeRound.lottery_type);

            const roundInfo = {
              lotteryName,
              roundDate: formattedRoundDate,
              winningResultStr
            };

            const targetId = layoffCmd.targetId;

            // 5. Output response
            if (layoffCmd.type === 'summary') {
              if (targetId) {
                let targetDealer = sortedDealers.find(d =>
                  (d.dealerCode && d.dealerCode.toLowerCase() === targetId.toLowerCase()) ||
                  (d.dealerName && d.dealerName.toLowerCase() === targetId.toLowerCase())
                );

                if (!targetDealer && upstreamConnections) {
                  const conn = (upstreamConnections || []).find((c: any) => {
                    const code = (c.upstream_code || c.upstream_profile?.member_code || '').trim().toLowerCase();
                    const name = (c.upstream_name || c.upstream_profile?.full_name || '').trim().toLowerCase();
                    return (code && code === targetId.toLowerCase()) || (name && name === targetId.toLowerCase());
                  });
                  if (conn) {
                    const dName = (conn.upstream_name || conn.upstream_profile?.full_name || 'ไม่ระบุเจ้ามือ').trim();
                    const dCode = (conn.upstream_code || conn.upstream_profile?.member_code || '').trim();
                    targetDealer = {
                      dealerKey: conn.id || dCode || dName,
                      dealerName: dName,
                      dealerCode: dCode,
                      totalBet: 0,
                      totalCommission: 0,
                      totalWin: 0,
                      winCount: 0,
                      ticketCount: 0,
                      net: 0,
                      winningTransfers: []
                    };
                  }
                }

                if (!targetDealer) {
                  await sendLineReply(replyToken, `❌ ไม่พบเจ้ามือตีออกที่มีรหัส "${targetId}" ในระบบค่ะ`);
                  continue;
                }

                const flexBubble = generateTargetedLayoffSummaryFlex(targetDealer, roundInfo);
                await sendLineReply(replyToken, {
                  type: 'flex',
                  altText: 'สรุปยอดตีออก: ' + targetDealer.dealerName,
                  contents: flexBubble
                }, groupId || userId);
              } else {
                const flexBubble = generateLayoffSummaryFlex(overallTotals, sortedDealers, roundInfo);
                await sendLineReply(replyToken, {
                  type: 'flex',
                  altText: 'สรุปยอดตีออกงวด ' + roundInfo.roundDate,
                  contents: flexBubble
                }, groupId || userId);
              }
            } else if (layoffCmd.type === 'winning') {
              if (targetId) {
                let targetDealer = sortedDealers.find(d =>
                  (d.dealerCode && d.dealerCode.toLowerCase() === targetId.toLowerCase()) ||
                  (d.dealerName && d.dealerName.toLowerCase() === targetId.toLowerCase())
                );

                if (!targetDealer && upstreamConnections) {
                  const conn = (upstreamConnections || []).find((c: any) => {
                    const code = (c.upstream_code || c.upstream_profile?.member_code || '').trim().toLowerCase();
                    const name = (c.upstream_name || c.upstream_profile?.full_name || '').trim().toLowerCase();
                    return (code && code === targetId.toLowerCase()) || (name && name === targetId.toLowerCase());
                  });
                  if (conn) {
                    const dName = (conn.upstream_name || conn.upstream_profile?.full_name || 'ไม่ระบุเจ้ามือ').trim();
                    const dCode = (conn.upstream_code || conn.upstream_profile?.member_code || '').trim();
                    targetDealer = {
                      dealerKey: conn.id || dCode || dName,
                      dealerName: dName,
                      dealerCode: dCode,
                      totalBet: 0,
                      totalCommission: 0,
                      totalWin: 0,
                      winCount: 0,
                      ticketCount: 0,
                      net: 0,
                      winningTransfers: []
                    };
                  }
                }

                if (!targetDealer) {
                  await sendLineReply(replyToken, `❌ ไม่พบเจ้ามือตีออกที่มีรหัส "${targetId}" ในระบบค่ะ`);
                  continue;
                }

                const winningTransfers = targetDealer.winningTransfers || [];
                const msg = formatLayoffWinningBetsMessage(winningTransfers, targetDealer, roundInfo);
                await sendLineReply(replyToken, msg, groupId || userId);
              } else {
                const winningTransfers = overallTotals.winningTransfers || [];
                const msg = formatLayoffWinningBetsMessage(winningTransfers, null, roundInfo);
                await sendLineReply(replyToken, msg, groupId || userId);
              }
            }
            continue;
          }

          // ─── COMMAND: /ผูกผู้ช่วย, /ยกเลิกผู้ช่วย, /ผู้ช่วย, /ปิดรับอัตโนมัติ, /เปิดรับอัตโนมัติ ───
          const isBindAssistantAttempt = /^\/ผูกผู้ช่วย(?:\s|$)/.test(text);
          const isUnbindAssistantAttempt = /^\/ยกเลิกผู้ช่วย(?:\s|$)/.test(text);
          const listAssistantsCmd = parseListAssistantsCommand(text);
          const autoRegisterCmd = parseAutoRegisterCommand(text);

          if (isBindAssistantAttempt || isUnbindAssistantAttempt || listAssistantsCmd || autoRegisterCmd) {
            const targetDealerId = groupLink?.dealer_id || privateSession?.dealer_id || null;
            if (!targetDealerId) {
              await sendLineReply(replyToken, `❌ กลุ่มนี้ยังไม่ได้ผูกกับเจ้ามือ หรือท่านยังไม่ได้เชื่อมต่อระบบค่ะ`);
              continue;
            }

            // Check authorization (Dealer, Admin, Superadmin, or active Manager)
            const { data: cmdSenderProfile } = await supabase
              .from('profiles')
              .select('id, full_name, is_active, role')
              .eq('line_user_id', userId)
              .eq('is_active', true)
              .maybeSingle();

            let isCmdManager = false;
            const { data: cmdMgr } = await supabase
              .from('line_managers')
              .select('id')
              .eq('dealer_id', targetDealerId)
              .eq('line_user_id', userId)
              .eq('is_active', true)
              .maybeSingle();
            isCmdManager = !!cmdMgr;

            if (!checkLayoffAuthorization(cmdSenderProfile, targetDealerId, isCmdManager)) {
              await sendLineReply(replyToken, `❌ คำสั่งนี้ใช้ได้เฉพาะ เจ้ามือ / แอดมิน / ผู้จัดการ เท่านั้นค่ะ`);
              continue;
            }

            // 1. /ปิดรับอัตโนมัติ & /เปิดรับอัตโนมัติ
            if (autoRegisterCmd) {
              if (!groupLink) {
                await sendLineReply(replyToken, `❌ คำสั่งนี้ใช้ได้เฉพาะภายในกลุ่ม LINE ที่ผูกกับเจ้ามือแล้วเท่านั้นค่ะ`);
                continue;
              }
              const { error: toggleErr } = await supabase
                .from('line_groups')
                .update({
                  disable_auto_register: autoRegisterCmd.disable,
                  updated_at: new Date().toISOString()
                })
                .eq('id', groupLink.id);

              if (toggleErr) {
                console.error('Error updating disable_auto_register:', toggleErr);
                await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาดในการบันทึกตั้งค่ากลุ่ม กรุณาลองใหม่อีกครั้งค่ะ`);
              } else if (autoRegisterCmd.disable) {
                await sendLineReply(
                  replyToken,
                  `🔒 ปิดการสมัครสมาชิกอัตโนมัติสำหรับกลุ่มนี้แล้วค่ะ\n\n` +
                  `เมื่อมีสมาชิกใหม่เข้ากลุ่ม บอทจะไม่สร้างบัญชีใหม่อัตโนมัติ แต่จะแจ้ง LINE UID เพื่อให้แอดมินใช้คำสั่ง /ผูกผู้ช่วย หรือเพิ่มที่หน้าเว็บได้เลยค่ะ`
                );
              } else {
                await sendLineReply(
                  replyToken,
                  `🔓 เปิดการสมัครสมาชิกอัตโนมัติสำหรับกลุ่มนี้แล้วค่ะ\nเมื่อมีสมาชิกใหม่เข้ากลุ่ม บอทจะสร้างบัญชีให้อัตโนมัติตามปกติ (ยกเว้นผู้ช่วยคีย์ที่ผูกไว้ล่วงหน้า)`
                );
              }
              continue;
            }

            // 2. /ผูกผู้ช่วย [รหัสสมาชิกหลัก] [UID หรือ รหัส 5 ตัว] [ชื่อเรียก(ไม่บังคับ)]
            if (isBindAssistantAttempt) {
              const bindCmd = parseBindAssistantCommand(text);
              if (!bindCmd) {
                await sendLineReply(
                  replyToken,
                  `❌ รูปแบบคำสั่งไม่ถูกต้องค่ะ\n\n` +
                  `📌 ตัวอย่างการใช้งาน:\n` +
                  `• /ผูกผู้ช่วย 10050 U4c8f56532d5253f6a2a7538bf5aee897 น้องมด\n` +
                  `• /ผูกผู้ช่วย 10050 10099 น้องมด\n\n` +
                  `(รหัสแรก = บัญชีสมาชิกหลัก, ค่าที่สอง = LINE UID หรือรหัส 5 ตัวของผู้ช่วย)`
                );
                continue;
              }

              // Find primary member by member_code
              const { data: primaryProfile } = await supabase
                .from('profiles')
                .select('id, full_name, member_code')
                .eq('member_code', bindCmd.primaryCode)
                .maybeSingle();

              if (!primaryProfile) {
                await sendLineReply(replyToken, `❌ ไม่พบบัญชีสมาชิกหลักรหัส "${bindCmd.primaryCode}" ในระบบค่ะ`);
                continue;
              }

              // Resolve target LINE UID (either direct UID or 5-digit member_code of newly joined user)
              let targetUid = '';
              let resolvedAssistantName = bindCmd.assistantName;
              if (isLineUserIdFormat(bindCmd.targetRef)) {
                targetUid = bindCmd.targetRef;
              } else {
                const { data: refProfile } = await supabase
                  .from('profiles')
                  .select('id, full_name, line_user_id')
                  .eq('member_code', bindCmd.targetRef)
                  .maybeSingle();

                if (!refProfile || !refProfile.line_user_id) {
                  await sendLineReply(
                    replyToken,
                    `❌ ไม่พบ LINE UID ของรหัส "${bindCmd.targetRef}" ค่ะ\nกรุณาตรวจสอบรหัส 5 ตัว หรือระบุ LINE UID (ขึ้นต้นด้วย U...) โดยตรงค่ะ`
                  );
                  continue;
                }
                targetUid = refProfile.line_user_id;
                if (!resolvedAssistantName && refProfile.full_name) {
                  resolvedAssistantName = refProfile.full_name;
                }
              }

              // Fetch LINE display name if assistant name is still empty
              if (!resolvedAssistantName && groupId) {
                const fetched = await fetchLineUserProfile(groupId, targetUid, event.source?.type || 'group');
                if (fetched?.displayName) {
                  resolvedAssistantName = fetched.displayName;
                }
              }

              const { data: bindRes, error: bindErr } = await supabase.rpc('bind_member_line_assistant', {
                p_dealer_id: targetDealerId,
                p_profile_id: primaryProfile.id,
                p_line_user_id: targetUid,
                p_assistant_name: resolvedAssistantName
              });

              if (bindErr || !bindRes) {
                console.error('Error calling bind_member_line_assistant:', bindErr);
                await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาดในการผูกผู้ช่วยคีย์: ${bindErr?.message || 'Unknown error'}`);
                continue;
              }

              if (!bindRes.success) {
                await sendLineReply(replyToken, `❌ ไม่สามารถผูกผู้ช่วยคีย์ได้\n${bindRes.message || 'กรุณาตรวจสอบข้อมูลอีกครั้ง'}`);
                continue;
              }

              const aRow = bindRes.assistant || {};
              let replyMsg =
                `✅ ผูกผู้ช่วยคีย์ข้อมูลสำเร็จแล้วค่ะ!\n` +
                `--------------------------\n` +
                `👤 บัญชีหลัก: คุณ ${bindRes.primary_name || primaryProfile.full_name} (${bindRes.primary_code || primaryProfile.member_code})\n` +
                `✍️ ผู้ช่วยคีย์: ${aRow.assistant_name || resolvedAssistantName || 'ผู้ช่วยคีย์'}\n` +
                `🆔 LINE UID: ${targetUid}\n` +
                `🔐 สิทธิ์: ${aRow.can_view_summary ? 'คีย์โพย + ดูสรุป/โพยถูก' : 'คีย์โพยอย่างเดียว (ยกเลิกได้เฉพาะใบที่คีย์เอง)'}`;

              if (bindRes.cleaned_up) {
                replyMsg += `\n\n🧹 ระบบได้ล้างบัญชีว่างที่สร้างอัตโนมัติ (${bindRes.cleaned_up_name || '-'} / ${bindRes.cleaned_up_code || '-'}) ออกให้เรียบร้อยแล้วค่ะ`;
              }

              await sendLineReply(replyToken, replyMsg);
              continue;
            }

            // 3. /ยกเลิกผู้ช่วย [UID หรือ ชื่อผู้ช่วย]
            if (isUnbindAssistantAttempt) {
              const unbindCmd = parseUnbindAssistantCommand(text);
              if (!unbindCmd) {
                await sendLineReply(replyToken, `❌ กรุณาระบุ LINE UID หรือชื่อผู้ช่วยที่ต้องการยกเลิก เช่น:\n/ยกเลิกผู้ช่วย U4c8f... หรือ /ยกเลิกผู้ช่วย น้องมด`);
                continue;
              }

              let matchedRows: any[] = [];
              if (isLineUserIdFormat(unbindCmd.targetRef)) {
                const { data } = await supabase
                  .from('member_line_assistants')
                  .select('id, line_user_id, assistant_name, profiles:profile_id(full_name, member_code)')
                  .eq('dealer_id', targetDealerId)
                  .eq('line_user_id', unbindCmd.targetRef);
                matchedRows = data || [];
              } else {
                const { data } = await supabase
                  .from('member_line_assistants')
                  .select('id, line_user_id, assistant_name, profiles:profile_id(full_name, member_code)')
                  .eq('dealer_id', targetDealerId)
                  .ilike('assistant_name', unbindCmd.targetRef);
                matchedRows = data || [];
              }

              if (matchedRows.length === 0) {
                await sendLineReply(replyToken, `❌ ไม่พบผู้ช่วยคีย์ที่ตรงกับ "${unbindCmd.targetRef}" ในระบบค่ะ`);
                continue;
              }

              if (matchedRows.length > 1) {
                const dupList = matchedRows
                  .map((r: any, idx: number) => `${idx + 1}. ${r.assistant_name} (${r.line_user_id}) → คุณ ${r.profiles?.full_name || '-'}`)
                  .join('\n');
                await sendLineReply(
                  replyToken,
                  `⚠️ พบชื่อผู้ช่วยซ้ำกัน ${matchedRows.length} รายการ กรุณาระบุ LINE UID แทนค่ะ:\n${dupList}`
                );
                continue;
              }

              const targetRow = matchedRows[0];
              const { error: delErr } = await supabase
                .from('member_line_assistants')
                .delete()
                .eq('id', targetRow.id)
                .eq('dealer_id', targetDealerId);

              if (delErr) {
                console.error('Error deleting assistant:', delErr);
                await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาดในการยกเลิกผู้ช่วยคีย์ค่ะ`);
                continue;
              }

              await sendLineReply(
                replyToken,
                `✅ ยกเลิกสิทธิ์ผู้ช่วยคีย์ "${targetRow.assistant_name || targetRow.line_user_id}" ออกจากบัญชี คุณ ${targetRow.profiles?.full_name || '-'} (${targetRow.profiles?.member_code || '-'}) เรียบร้อยแล้วค่ะ`
              );
              continue;
            }

            // 4. /ผู้ช่วย [รหัสสมาชิกหลัก(ไม่บังคับ)]
            if (listAssistantsCmd) {
              let query = supabase
                .from('member_line_assistants')
                .select('id, profile_id, line_user_id, assistant_name, can_view_summary, profiles:profile_id(full_name, member_code)')
                .eq('dealer_id', targetDealerId)
                .eq('is_active', true)
                .order('created_at', { ascending: true });

              if (listAssistantsCmd.primaryCode) {
                const { data: pProf } = await supabase
                  .from('profiles')
                  .select('id, full_name, member_code')
                  .eq('member_code', listAssistantsCmd.primaryCode)
                  .maybeSingle();

                if (!pProf) {
                  await sendLineReply(replyToken, `❌ ไม่พบสมาชิกรหัส "${listAssistantsCmd.primaryCode}" ในระบบค่ะ`);
                  continue;
                }
                query = query.eq('profile_id', pProf.id);
              }

              const { data: listRows, error: listErr } = await query;
              if (listErr) {
                console.error('Error listing assistants:', listErr);
                await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาดในการดึงรายชื่อผู้ช่วยคีย์ค่ะ`);
                continue;
              }

              if (!listRows || listRows.length === 0) {
                const scopeText = listAssistantsCmd.primaryCode ? `ของรหัส ${listAssistantsCmd.primaryCode}` : 'ในระบบ';
                await sendLineReply(replyToken, `📋 ยังไม่มีผู้ช่วยคีย์ข้อมูล${scopeText}ค่ะ`);
                continue;
              }

              // Group by primary member
              const grouped = new Map<string, { header: string; items: any[] }>();
              for (const row of listRows) {
                const prof = row.profiles as any;
                const key = row.profile_id;
                if (!grouped.has(key)) {
                  grouped.set(key, {
                    header: `👤 คุณ ${prof?.full_name || 'ไม่ระบุชื่อ'} (${prof?.member_code || '-'})`,
                    items: []
                  });
                }
                grouped.get(key)!.items.push(row);
              }

              let msg = `📋 รายชื่อผู้ช่วยคีย์ข้อมูล (${listRows.length} คน)\n==========================`;
              for (const group of grouped.values()) {
                msg += `\n${group.header}`;
                group.items.forEach((a: any, idx: number) => {
                  const permLabel = a.can_view_summary ? 'คีย์+ดูสรุป' : 'คีย์อย่างเดียว';
                  msg += `\n  ${idx + 1}. ${a.assistant_name || 'ผู้ช่วยคีย์'} [${permLabel}]\n     UID: ${a.line_user_id}`;
                });
                msg += `\n--------------------------`;
              }

              await sendLineReply(replyToken, msg.trim());
              continue;
            }
          }

          // ─── MANAGER COMMANDS ROUTER ───
          const isManagerCommand = 
            text.startsWith('/stats') || text.startsWith('/สมาชิก') || text.startsWith('/ยอดสมาชิก') ||
            text.startsWith('/ส่งแทน') ||
            text.startsWith('/ประกาศ') ||
            normText.startsWith('/โพยปิดหมด') ||
            normText.startsWith('/โพยเปิดหมด') ||
            normText.startsWith('/โพยเต็มหมด') ||
            normText.startsWith('/โพยย่อหมด') ||
            normText.startsWith('/โพยปกติ') ||
            normText.startsWith('/โพยปิด ') ||
            normText.startsWith('/โพยเปิด ') ||
            normText.startsWith('/โพยเต็ม ') ||
            normText.startsWith('/โพยย่อ ') ||
            normText.startsWith('/โพยปกติ ') ||
            parseTotalShortcutCommand(text).matched ||
            text.startsWith('/ยอดเหลือ') || text.startsWith('/ยอดเกิน') ||
            text.startsWith('/เลขรวม') || text.startsWith('/เลขเหลือ') ||
            text.startsWith('/เลขตี') || text.startsWith('/เลขตีออก') ||
            text.startsWith('/excess') || text.startsWith('/เลขเกิน') ||
            text.startsWith('/transfer') || text.startsWith('/ตีออก') || text.startsWith('/ตีออกเกิน') ||
            text.startsWith('/เอาคืน') || text.startsWith('/return') ||
            text.startsWith('/คนส่ง') || text.startsWith('/ใครส่ง') || text.startsWith('/ส่งเลข') ||
            text.startsWith('/summary') || text.startsWith('/สรุป') ||
            text.startsWith('/help') || text.startsWith('/คำสั่ง') ||
            text.startsWith('/แจ้งผล') ||
            text.startsWith('/กำไร') ||
            text.startsWith('/สร้าง') ||
            text === '/เปิด' || text.startsWith('/เปิด ') || text === '/ปิด' || text === '/เริ่มขาย' ||
            text.toLowerCase() === 'y' || text === 'ยืนยัน';

          if (isManagerCommand) {
            if (!groupLink && !privateSession) {
              // Not a registered group and no active private session, ignore it
              continue;
            }

            const dealerId = activeDealerId;

            // Check sender profile, manager, legacy assistant, and per-group assistant in parallel
            const [{ data: manager }, { data: initialProfile }, { data: groupAssistant }, { data: groupPrimaryAssistant }] = await Promise.all([
              supabase
                .from('line_managers')
                .select('*')
                .eq('dealer_id', dealerId)
                .eq('line_user_id', userId)
                .eq('is_active', true)
                .maybeSingle(),
              supabase
                .from('profiles')
                .select('id, full_name, is_active, role')
                .eq('line_user_id', userId)
                .eq('is_active', true)
                .maybeSingle(),
              dealerId
                ? supabase
                    .from('member_line_assistants')
                    .select('id, profile_id, assistant_name, can_view_summary')
                    .eq('dealer_id', dealerId)
                    .eq('line_user_id', userId)
                    .eq('is_active', true)
                    .maybeSingle()
                : Promise.resolve({ data: null }),
              groupLink && !isPrivateChat
                ? supabase
                    .from('line_group_assistants')
                    .select('id, line_group_id, line_user_id, assistant_name, source_profile_id, can_view_summary, is_active')
                    .eq('line_group_id', groupId)
                    .eq('line_user_id', userId)
                    .maybeSingle()
                : Promise.resolve({ data: null })
            ]);

            let profile = initialProfile;
            const senderProfile = initialProfile;
            const isStaff = profile?.role === 'dealer' || profile?.role === 'superadmin' || profile?.role === 'admin';
            const isAdminOrDealer = isStaff || (manager && manager.role === 'admin');
            const isStaffOrManager = Boolean(manager || isStaff);

            let hideCommissionForSender = false;
            let assistantLineUidFilter: string | null = null;
            let assistantDisplayNameForSummary: string | null = null;

            const isTotalCommand = parseTotalShortcutCommand(text).matched;
            const isSummaryCommand = text.startsWith('/summary') || text.startsWith('/สรุป');
            const isHelpCommand = text.startsWith('/help') || text.startsWith('/คำสั่ง');
            const isReportCommand = text.startsWith('/แจ้งผล');
            const isOpenCloseCommand = text === '/เปิด' || text === '/ปิด' || text === '/เริ่มขาย' || text.startsWith('/สร้าง');
            const memberBankCmd = parseMemberBankCommand(text);
            const isMemberBankCommand = memberBankCmd !== null;
            let showOwnOnly = false;
            let targetUserId: string | null = null;
            let memberProfileName = '';

            if (isSinglePrimaryGroup(groupLink)) {
              const resolvedCmdSender = resolveSinglePrimarySender({
                groupLink,
                senderProfile: profile,
                senderLineUserId: userId,
                isStaffOrManager,
                groupAssistant: groupPrimaryAssistant as GroupAssistantMeta | null,
              });

              if (resolvedCmdSender.mode === 'blocked_assistant') {
                if (isTotalCommand || isSummaryCommand) {
                  await sendLineReply(replyToken, `❌ สิทธิ์การใช้งานของคุณในกลุ่มนี้ถูกปิดไว้ชั่วคราว กรุณาติดต่อเจ้ามือหรือผู้ดูแลค่ะ`);
                }
                continue;
              }

              if (resolvedCmdSender.mode === 'group_assistant') {
                if ((isTotalCommand || isSummaryCommand) && !resolvedCmdSender.canViewSummary) {
                  await sendLineReply(
                    replyToken,
                    `❌ บัญชีผู้ช่วยคีย์ของคุณยังไม่ได้รับอนุญาตให้ดูสรุปยอดค่ะ กรุณาแจ้งเจ้ามือเปิดสิทธิ์ให้ในหน้าตั้งค่า LINE Bot`
                  );
                  continue;
                }
                const { data: targetProfile } = await supabase
                  .from('profiles')
                  .select('id, full_name, is_active, role')
                  .eq('id', resolvedCmdSender.targetProfileId)
                  .eq('is_active', true)
                  .maybeSingle();
                if (targetProfile) {
                  profile = targetProfile;
                  hideCommissionForSender = true;
                  assistantLineUidFilter = userId;
                  assistantDisplayNameForSummary = resolvedCmdSender.assistantDisplayName;
                }
              } else if (resolvedCmdSender.mode === 'needs_primary_setup' && !isStaffOrManager && (isTotalCommand || isSummaryCommand)) {
                await sendLineReply(replyToken, `ℹ️ กลุ่มนี้ยังไม่ได้ตั้งบัญชีหลัก กรุณาให้สมาชิกคนแรกสมัครบัญชีด้วยอีเมลหรือแจ้งเจ้ามือเลือกบัญชีหลักในหน้าเว็บค่ะ`);
                continue;
              }
            } else if (groupAssistant && !manager && !isStaff) {
              const { data: targetProfile } = await supabase
                .from('profiles')
                .select('id, full_name, is_active, role')
                .eq('id', groupAssistant.profile_id)
                .eq('is_active', true)
                .maybeSingle();
              if (targetProfile) {
                profile = targetProfile;
                hideCommissionForSender = true;
                assistantLineUidFilter = userId;
                assistantDisplayNameForSummary = groupAssistant.assistant_name || senderProfile?.full_name || 'ผู้ช่วยคีย์';
              }
            } else if (privateSession && privateSession.is_assistant) {
              const { data: targetProfile } = await supabase
                .from('profiles')
                .select('id, full_name, is_active, role')
                .eq('id', privateSession.target_user_id)
                .eq('is_active', true)
                .maybeSingle();
              if (targetProfile) {
                profile = targetProfile;
                hideCommissionForSender = true;
                assistantLineUidFilter = userId;
                assistantDisplayNameForSummary = privateSession.assistant_name || senderProfile?.full_name || 'ผู้ช่วยคีย์';
              }
            }

            if (!manager && !isStaff) {
              if (!isSinglePrimaryGroup(groupLink) && groupAssistant && (isTotalCommand || isSummaryCommand) && !canAssistantRunCommand(groupAssistant, 'summary')) {
                await sendLineReply(
                  replyToken,
                  `❌ บัญชีผู้ช่วยคีย์ของคุณเปิดสิทธิ์ไว้สำหรับคีย์โพยเท่านั้น หากต้องการดูสรุปยอดกรุณาแจ้งเจ้ามือเปิดสิทธิ์ให้ค่ะ`
                );
                continue;
              }

              if (isTotalCommand || isSummaryCommand || isHelpCommand || isOpenCloseCommand || isReportCommand || isMemberBankCommand) {
                // Check member permissions toggles
                const memberPerms = groupLink ? (groupLink.member_permissions || {}) : { total: true, summary: true, help: true };

                if (isTotalCommand && memberPerms.total === false) {
                  await sendLineReply(replyToken, `❌ ดีลเลอร์ปิดการใช้งานรายงานยอดรวมสำหรับสมาชิกในกลุ่มนี้`);
                  continue;
                }

                if (isSummaryCommand && memberPerms.summary === false) {
                  await sendLineReply(replyToken, `❌ ดีลเลอร์ปิดการใช้งานสรุปยอดและรางวัลสำหรับสมาชิกในกลุ่มนี้`);
                  continue;
                }

                if (isHelpCommand && memberPerms.help === false) {
                  await sendLineReply(replyToken, `❌ ดีลเลอร์ปิดการใช้งานคู่มือคำสั่งในกลุ่มนี้`);
                  continue;
                }

                if (!profile) {
                  // If they typed a slash command but are not linked, notify them so they can copy their LINE User ID
                  await sendLineReply(replyToken, [
                    `❌ คุณยังไม่ได้เชื่อมบัญชี LINE ของคุณกับระบบ Big Lotto\nกรุณานำ LINE User ID ด้านล่างไปใส่ในเมนูโปรไฟล์บนเว็บเพื่อเชื่อมต่อ \nหรือแจ้ง admin เพื่อช่วยเหลือในการเชื่อมต่อ`,
                    userId
                  ]);
                  continue;
                }

                // Check active membership with the group's dealer (skip check if profile is the dealer)
                let membershipOk = profile.id === dealerId;
                if (!membershipOk) {
                  const { data: membership } = await supabase
                    .from('user_dealer_memberships')
                    .select('id')
                    .eq('user_id', profile.id)
                    .eq('dealer_id', dealerId)
                    .eq('status', 'active')
                    .maybeSingle();
                  membershipOk = Boolean(membership);
                }

                if (!membershipOk) {
                  const replyMsg = groupLink 
                    ? `❌ ขออภัยค่ะ คุณ ${profile.full_name} ไม่มีสิทธิ์ใช้งานกลุ่มนี้ หรือสิทธิ์ของท่านถูกระงับชั่วคราว`
                    : `❌ ขออภัยค่ะ คุณ ${profile.full_name} ไม่มีสิทธิ์ส่งโพยกับเจ้ามือรายนี้ หรือสิทธิ์ของท่านถูกระงับ/ปฏิเสธชั่วคราวค่ะ`;
                  await sendLineReply(replyToken, replyMsg);
                  continue;
                }

                if (isOpenCloseCommand || isReportCommand) {
                  let replyMsg = `❌ สมาชิกไม่มีสิทธิ์ใช้งานคำสั่งนี้`;
                  if (text.startsWith('/สร้าง')) {
                    replyMsg = `❌ สมาชิกไม่มีสิทธิ์สร้างงวดหวยได้`;
                  } else if (text === '/เปิด' || text === '/ปิด' || text === '/เริ่มขาย') {
                    replyMsg = `❌ สมาชิกไม่มีสิทธิ์ปิดรับหรือเปิดรับได้`;
                  }
                  await sendLineReply(replyToken, replyMsg);
                  continue;
                }

                showOwnOnly = true;
                targetUserId = profile.id;
                memberProfileName = assistantDisplayNameForSummary || profile.full_name || 'Member';
              } else {
                // Not a manager/staff and not a total/summary command, ignore silently
                continue;
              }
            } else if (manager && !isAdminOrDealer && (isOpenCloseCommand || isReportCommand)) {
              // The sender is a manager but NOT an admin, and they are executing an admin command
              await sendLineReply(replyToken, `❌ เฉพาะแอดมินหรือเจ้ามือหลักเท่านั้นที่มีสิทธิ์ใช้งานคำสั่งนี้`);
              continue;
            }

            const permissions = isAdminOrDealer
              ? { can_view_stats: true, can_view_total: true, can_view_excess: true, can_transfer: true }
              : (manager?.permissions || {});

            const chatScopeCtx = {
              isPrivateChat,
              isAdminGroup: Boolean(groupLink?.is_admin_group),
              isAuthorizedSender: !showOwnOnly
            };

            if (!text.startsWith('/summary') && !text.startsWith('/สรุป') && !isMemberBankCommand) {
              if (shouldBlockAdminCommandInMemberGroup({ text, normText, ctx: chatScopeCtx })) {
                await sendLineReply(replyToken, ADMIN_GROUP_ONLY_MESSAGE);
                continue;
              }
            }

            // ─── COMMAND: Member Bank Account Management (/เพิ่ม บช, /ลบ บช, /บช หลัก, /บช) ───
            if (memberBankCmd) {
              if (hideCommissionForSender) {
                await sendLineReply(replyToken, `❌ บัญชีผู้ช่วยคีย์ไม่สามารถจัดการบัญชีธนาคารของสมาชิกหลักได้ค่ะ`);
                continue;
              }
              if (!profile?.id) {
                await sendLineReply(replyToken, [
                  `❌ คุณยังไม่ได้เชื่อมบัญชี LINE ของคุณกับระบบ Big Lotto\nกรุณานำ LINE User ID ด้านล่างไปใส่ในเมนูโปรไฟล์บนเว็บเพื่อเชื่อมต่อ`,
                  userId
                ]);
                continue;
              }

              const { data: existingBanks, error: bankFetchErr } = await supabase
                .from('user_bank_accounts')
                .select('id, bank_name, bank_account, account_name, is_default')
                .eq('user_id', profile.id)
                .order('is_default', { ascending: false })
                .order('created_at', { ascending: true });

              if (bankFetchErr) {
                await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาดในการดึงข้อมูลบัญชีธนาคารค่ะ`);
                continue;
              }

              const memberBankList = existingBanks || [];

              if (memberBankCmd.type === 'list') {
                const listStr = formatMemberBankListText(memberBankList);
                await sendLineReply(
                  replyToken,
                  `🏦 บัญชีธนาคารของคุณ (${memberBankList.length} บัญชี)\n${listStr}\n\n` +
                  `คำสั่งจัดการบัญชี:\n` +
                  `• /เพิ่ม บช (เพิ่มบัญชีใหม่)\n` +
                  `• /บช หลัก [เลขบัญชี] (ตั้งเป็นบัญชีหลัก)\n` +
                  `• /ลบ บช [เลขบัญชี] (ลบบัญชี)`
                );
                continue;
              }

              if (memberBankCmd.type === 'add') {
                if (!memberBankCmd.valid) {
                  const errHint = memberBankCmd.reason === 'invalid_account_number'
                    ? `⚠️ รูปแบบเลขบัญชีไม่ถูกต้อง (ต้องเป็นตัวเลข 9–15 หลัก)\n\n`
                    : '';
                  await sendLineReply(replyToken, `${errHint}${ADD_BANK_HELP_TEXT}`);
                  continue;
                }

                const duplicate = memberBankList.find(
                  (b: any) => normalizeBankAccountDigits(b.bank_account) === memberBankCmd.accountDigits
                );
                if (duplicate) {
                  await sendLineReply(
                    replyToken,
                    `ℹ️ เลขบัญชี ${duplicate.bank_account} (${duplicate.bank_name}) มีอยู่ในระบบแล้วค่ะ ไม่ต้องเพิ่มซ้ำ`
                  );
                  continue;
                }

                const isFirstAccount = memberBankList.length === 0;
                const { error: insertErr } = await supabase
                  .from('user_bank_accounts')
                  .insert({
                    user_id: profile.id,
                    bank_name: memberBankCmd.bankName,
                    bank_account: memberBankCmd.bankAccount,
                    account_name: memberBankCmd.accountName || null,
                    is_default: isFirstAccount
                  });

                if (insertErr) {
                  await sendLineReply(replyToken, `❌ ไม่สามารถเพิ่มบัญชีได้: ${insertErr.message}`);
                  continue;
                }

                const defaultNote = isFirstAccount ? `\n⭐ ตั้งเป็นบัญชีหลักให้อัตโนมัติแล้วค่ะ` : '';
                const nameLine = memberBankCmd.accountName ? `\nชื่อบัญชี: ${memberBankCmd.accountName}` : '';
                await sendLineReply(
                  replyToken,
                  `✅ เพิ่มบัญชีธนาคารสำเร็จ!\n` +
                  `ธนาคาร: ${memberBankCmd.bankName}\n` +
                  `เลขบัญชี: ${memberBankCmd.bankAccount}${nameLine}${defaultNote}`
                );
                continue;
              }

              if (memberBankCmd.type === 'delete_request') {
                if (!memberBankCmd.accountDigits) {
                  const listStr = formatMemberBankListText(memberBankList);
                  await sendLineReply(
                    replyToken,
                    `⚠️ กรุณาระบุเลขบัญชีที่ต้องการลบ เช่น\n/ลบ บช 6621607806\n\nบัญชีของคุณ:\n${listStr}`
                  );
                  continue;
                }

                const matched = memberBankList.find(
                  (b: any) => normalizeBankAccountDigits(b.bank_account) === memberBankCmd.accountDigits
                );
                if (!matched) {
                  const listStr = memberBankList.length > 0
                    ? `\n\nบัญชีของคุณที่มีอยู่:\n${formatMemberBankListText(memberBankList)}`
                    : '';
                  await sendLineReply(
                    replyToken,
                    `❌ ไม่พบเลขบัญชี ${memberBankCmd.rawAccount} ในรายการบัญชีของคุณค่ะ${listStr}`
                  );
                  continue;
                }

                const nameLine = matched.account_name ? `\nชื่อบัญชี: ${matched.account_name}` : '';
                const confirmMsg =
                  `⚠️ ยืนยันการลบบัญชีธนาคาร?\n` +
                  `ธนาคาร: ${matched.bank_name}\n` +
                  `เลขบัญชี: ${matched.bank_account}${nameLine}\n\n` +
                  `กดปุ่มด้านล่างเพื่อยืนยันค่ะ`;

                await sendLineReply(
                  replyToken,
                  attachQuickReply(confirmMsg, buildDeleteBankConfirmQuickReply(memberBankCmd.accountDigits))
                );
                continue;
              }

              if (memberBankCmd.type === 'delete_cancel') {
                await sendLineReply(replyToken, `ยกเลิกการลบบัญชีธนาคารแล้วค่ะ`);
                continue;
              }

              if (memberBankCmd.type === 'delete_confirm') {
                const matched = memberBankList.find(
                  (b: any) => normalizeBankAccountDigits(b.bank_account) === memberBankCmd.accountDigits
                );
                if (!matched) {
                  await sendLineReply(replyToken, `❌ ไม่พบเลขบัญชีนี้ในระบบค่ะ (อาจถูกลบไปแล้ว)`);
                  continue;
                }

                const { error: delErr } = await supabase
                  .from('user_bank_accounts')
                  .delete()
                  .eq('id', matched.id)
                  .eq('user_id', profile.id);

                if (delErr) {
                  await sendLineReply(replyToken, `❌ ไม่สามารถลบบัญชีได้: ${delErr.message}`);
                  continue;
                }

                let promotedMsg = '';
                const remaining = memberBankList.filter((b: any) => b.id !== matched.id);
                if (matched.is_default && remaining.length > 0 && !remaining.some((b: any) => b.is_default)) {
                  await supabase
                    .from('user_bank_accounts')
                    .update({ is_default: true })
                    .eq('id', remaining[0].id)
                    .eq('user_id', profile.id);
                  promotedMsg = `\n⭐ ตั้ง ${remaining[0].bank_name} ${remaining[0].bank_account} เป็นบัญชีหลักแทนแล้วค่ะ`;
                }

                await sendLineReply(
                  replyToken,
                  `✅ ลบบัญชี ${matched.bank_name} ${matched.bank_account} เรียบร้อยแล้วค่ะ${promotedMsg}`
                );
                continue;
              }

              if (memberBankCmd.type === 'set_default') {
                if (!memberBankCmd.accountDigits) {
                  const listStr = formatMemberBankListText(memberBankList);
                  await sendLineReply(
                    replyToken,
                    `⚠️ กรุณาระบุเลขบัญชีที่ต้องการตั้งเป็นบัญชีหลัก เช่น\n/บช หลัก 6621607806\n\nบัญชีของคุณ:\n${listStr}`
                  );
                  continue;
                }

                const matched = memberBankList.find(
                  (b: any) => normalizeBankAccountDigits(b.bank_account) === memberBankCmd.accountDigits
                );
                if (!matched) {
                  const listStr = memberBankList.length > 0
                    ? `\n\nบัญชีของคุณที่มีอยู่:\n${formatMemberBankListText(memberBankList)}`
                    : '';
                  await sendLineReply(
                    replyToken,
                    `❌ ไม่พบเลขบัญชี ${memberBankCmd.rawAccount} ในรายการบัญชีของคุณค่ะ\nกรุณาเพิ่มบัญชีก่อนด้วยคำสั่ง /เพิ่ม บช${listStr}`
                  );
                  continue;
                }

                const { error: resetErr } = await supabase
                  .from('user_bank_accounts')
                  .update({ is_default: false })
                  .eq('user_id', profile.id)
                  .neq('id', matched.id);

                if (resetErr) {
                  await sendLineReply(replyToken, `❌ ไม่สามารถเปลี่ยนบัญชีหลักได้: ${resetErr.message}`);
                  continue;
                }

                const { error: setErr } = await supabase
                  .from('user_bank_accounts')
                  .update({ is_default: true })
                  .eq('id', matched.id)
                  .eq('user_id', profile.id);

                if (setErr) {
                  await sendLineReply(replyToken, `❌ ไม่สามารถตั้งบัญชีหลักได้: ${setErr.message}`);
                  continue;
                }

                const nameLine = matched.account_name ? `\nชื่อบัญชี: ${matched.account_name}` : '';
                await sendLineReply(
                  replyToken,
                  `⭐ ตั้งบัญชีหลักเรียบร้อยแล้วค่ะ\n` +
                  `ธนาคาร: ${matched.bank_name}\n` +
                  `เลขบัญชี: ${matched.bank_account}${nameLine}`
                );
                continue;
              }
            }

            // ─── COMMAND: /สมาชิก หรือ /stats ───
            if (text.startsWith('/stats') || text.startsWith('/สมาชิก') || text.startsWith('/ยอดสมาชิก')) {
              if (!permissions.can_view_stats) {
                await sendLineReply(replyToken, `❌ คุณไม่มีสิทธิ์เข้าถึงรายงานข้อมูลสมาชิก`);
                continue;
              }
              
              let searchName = '';
              if (text.startsWith('/stats')) {
                searchName = text.substring('/stats'.length).trim().toLowerCase();
              } else if (text.startsWith('/สมาชิก')) {
                searchName = text.substring('/สมาชิก'.length).trim().toLowerCase();
              } else if (text.startsWith('/ยอดสมาชิก')) {
                searchName = text.substring('/ยอดสมาชิก'.length).trim().toLowerCase();
              }

              const { data: memberships, error: memErr } = await supabase
                .from('user_dealer_memberships')
                .select(`
                  user_id,
                  profiles:user_id (
                    full_name,
                    balance,
                    line_user_id,
                    member_code
                  )
                `)
                .eq('dealer_id', dealerId)
                .eq('status', 'active');

              if (memErr || !memberships || memberships.length === 0) {
                await sendLineReply(replyToken, `📊 ไม่พบสมาชิกที่เชื่อมต่อกับระบบดีลเลอร์ของคุณในขณะนี้`);
                continue;
              }

              let filteredMembers = memberships;
              if (searchName) {
                filteredMembers = memberships.filter((m: any) => 
                  m.profiles?.full_name?.toLowerCase().includes(searchName) ||
                  m.profiles?.member_code?.includes(searchName)
                );
                if (filteredMembers.length === 0) {
                  await sendLineReply(replyToken, `📊 ไม่พบสมาชิกที่มีชื่อหรือรหัสสอดคล้องกับ "${searchName}"`);
                  continue;
                }
              }

              const { data: activeRound } = await supabase
                .from('lottery_rounds')
                .select('id, round_date, close_time')
                .eq('dealer_id', dealerId)
                .eq('lottery_type', groupLink.lottery_type)
                .in('status', ['open', 'closed', 'announced'])
                .is('dealer_deleted_at', null)
        .is('audit_locked_at', null)
                .order('created_at', { ascending: false })
                .limit(1)
                .maybeSingle();

              const sumMap: Record<string, number> = {};
              const commMap: Record<string, number> = {};
              if (activeRound) {
                let submissions = [];
                try {
                  submissions = await fetchAllSubmissions(activeRound.id);
                } catch (err) {
                  console.error('Error in stats fetchAllSubmissions:', err);
                }

                (submissions || []).forEach((s: any) => {
                  sumMap[s.user_id] = (sumMap[s.user_id] || 0) + Number(s.amount);
                  commMap[s.user_id] = (commMap[s.user_id] || 0) + Number(s.commission_amount || 0);
                });
              }

              let summaryText = `📊 รายงานยอดสมาชิก (${groupLink.lottery_type.toUpperCase()})\n`;
              const roundDateStr = getRoundDisplayDate(activeRound, true);
              if (roundDateStr) {
                summaryText += `      งวดวันที่ ${roundDateStr}\n`;
              }
              summaryText += `--------------------------\n`;
              summaryText += `ยอด       คอม      เหลือ\n`;
              summaryText += `--------------------------\n`;
              
              // Sort members by total bet amount descending
              filteredMembers.sort((a: any, b: any) => {
                const totalA = sumMap[a.user_id] || 0;
                const totalB = sumMap[b.user_id] || 0;
                return totalB - totalA;
              });

              filteredMembers.forEach((m: any) => {
                const profile = m.profiles || {};
                const name = profile.full_name || 'Unknown User';
                const codeStr = profile.member_code ? ` (รหัส: ${profile.member_code})` : '';
                const betTotal = sumMap[m.user_id] || 0;
                const commTotal = commMap[m.user_id] || 0;
                const netTotal = betTotal - commTotal;
                summaryText += `คุณ ${name}${codeStr}\n`;
                summaryText += `฿${betTotal.toLocaleString('th-TH')}     ฿${commTotal.toLocaleString('th-TH')}      ฿${netTotal.toLocaleString('th-TH')}\n`;
                summaryText += `--------------------------\n`;
              });
              
              summaryText = summaryText.trimEnd();

              await sendLineReply(replyToken, summaryText);
              continue;
            }

            // ─── COMMAND: /คนส่ง หรือ /ใครส่ง หรือ /ส่งเลข ───
            if (text.startsWith('/คนส่ง') || text.startsWith('/ใครส่ง') || text.startsWith('/ส่งเลข')) {
              if (!permissions.can_view_stats) {
                await sendLineReply(replyToken, `❌ คุณไม่มีสิทธิ์เข้าถึงรายงานข้อมูลสมาชิก`);
                continue;
              }

              const { data: activeRound } = await supabase
                .from('lottery_rounds')
                .select('id, round_date, close_time')
                .eq('dealer_id', dealerId)
                .eq('lottery_type', groupLink.lottery_type)
                .in('status', ['open', 'closed', 'announced'])
                .is('dealer_deleted_at', null)
        .is('audit_locked_at', null)
                .order('created_at', { ascending: false })
                .limit(1)
                .maybeSingle();

              if (!activeRound) {
                await sendLineReply(replyToken, `❌ ไม่มีงวดที่กำลังเปิดรับแทงสำหรับหวยประเภท ${groupLink.lottery_type.toUpperCase()}`);
                continue;
              }

              const { flexMessage } = await generateIndividualSubmissionsSummaryFlex(activeRound.id, groupLink.lottery_type);
              await sendLineReply(replyToken, flexMessage);
              continue;
            }

            // ─── COMMAND: /สร้าง (Create Round) ───
            if (text.startsWith('/สร้าง')) {
              if (showOwnOnly) {
                await sendLineReply(replyToken, `❌ สมาชิกไม่มีสิทธิ์สร้างงวดหวยได้`);
                continue;
              }

              // Extract the targetType from the first line
              const lines = text.split('\n').map(l => l.trim()).filter(l => l.length > 0);
              const firstLine = lines[0];

              let typeInput = '';
              if (firstLine.startsWith('/สร้าง ')) {
                typeInput = firstLine.substring('/สร้าง '.length).trim();
              } else if (firstLine.startsWith('/สร้าง')) {
                typeInput = firstLine.substring('/สร้าง'.length).trim();
              }

              const targetType = parseLotteryType(typeInput);
              if (!targetType) {
                await sendLineReply(replyToken, `❌ ไม่พบประเภทหวย "${typeInput}" (ประเภทที่รองรับ: ไทย, ลาว, ฮานอย, หุ้น)`);
                continue;
              }

              // Check if there is an open round that hasn't been announced yet
              const { data: existingRound } = await supabase
                .from('lottery_rounds')
                .select('id, round_date')
                .eq('dealer_id', dealerId)
                .eq('lottery_type', targetType)
                .eq('is_result_announced', false)
                .is('dealer_deleted_at', null)
        .is('audit_locked_at', null)
                .maybeSingle();

              if (existingRound) {
                await sendLineReply(
                  replyToken, 
                  `❌ ไม่สามารถสร้างงวดใหม่ได้ เนื่องจากมีงวด ${targetType.toUpperCase()} ที่ยังไม่ได้ประกาศผลค้างอยู่ในระบบ (งวดวันที่ ${formatToThaiBudDate(existingRound.round_date)})`
                );
                continue;
              }

              // Constants for default settings
              const DEFAULT_LIMITS_BY_TYPE: Record<string, Record<string, number>> = {
                thai: {
                  run_top: 5000,
                  run_bottom: 5000,
                  pak_top: 3000,
                  pak_bottom: 3000,
                  '2_top': 1000,
                  '2_front': 1000,
                  '2_center': 1000,
                  '2_run': 1000,
                  '2_bottom': 1000,
                  '3_top': 500,
                  '3_tod': 1000,
                  '3_bottom': 1000,
                  '4_float': 1000,
                  '5_float': 1000,
                },
                lao: {
                  '4_set': 1,
                  '3_set': 1,
                  run_top: 5000,
                  run_bottom: 5000,
                  pak_top: 3000,
                  pak_bottom: 3000,
                  '2_top': 1000,
                  '2_front': 1000,
                  '2_bottom': 1000,
                  '2_center': 1000,
                  '2_run': 1000,
                  '3_top': 120,
                  '3_tod': 1000,
                  '4_float': 1000,
                  '5_float': 1000,
                },
                hanoi: {
                  '4_set': 1,
                  '3_set': 2,
                  run_top: 5000,
                  run_bottom: 5000,
                  pak_top: 5000,
                  pak_bottom: 5000,
                  '2_top': 1000,
                  '2_front': 1000,
                  '2_bottom': 1000,
                  '2_center': 1000,
                  '2_run': 1000,
                  '3_top': 500,
                  '3_tod': 500,
                  '4_float': 200,
                  '5_float': 100,
                },
                stock: {
                  '2_top': 1000,
                  '2_bottom': 1000,
                }
              };

              const DEFAULT_SET_PRICES_BY_TYPE: Record<string, Record<string, number>> = {
                lao: {
                  '4_set': 120,
                  '3_set': 120,
                },
                hanoi: {
                  '4_set': 120,
                  '3_set': 120,
                }
              };

              // Fetch saved default template if exists
              const { data: template } = await supabase
                .from('dealer_lottery_templates')
                .select('*')
                .eq('dealer_id', dealerId)
                .eq('lottery_type', targetType)
                .maybeSingle();

              const today = new Date();
              const templateOpenTime = template && template.open_time ? template.open_time : (targetType === 'thai' || targetType === 'lao' ? '06:00' : '08:00');
              const templateCloseTime = template && template.close_time ? template.close_time : (targetType === 'thai' ? '14:05' : (targetType === 'lao' ? '20:15' : '20:00'));

              let roundDate = '';
              let openTime = '';
              let closeTime = '';
              let closeTimeStr = templateCloseTime;

              if (lines.length === 1) {
                roundDate = getBangkokDateString(today);
                openTime = getBangkokISOString(today, templateOpenTime);
                closeTime = getBangkokISOString(today, templateCloseTime);
              } else if (lines.length === 2) {
                const parsedClose = parseThaiOrWesternDateTimeToBangkokISO(lines[1], templateCloseTime);
                if (!parsedClose) {
                  await sendLineReply(replyToken, `❌ รูปแบบวันเวลาปิดไม่ถูกต้อง (ตัวอย่าง: 16-7-69/15.00 หรือ 16-7-26/15:00)`);
                  continue;
                }

                // Open date and time is "now" in Bangkok
                const formatter = new Intl.DateTimeFormat('en-US', {
                  timeZone: 'Asia/Bangkok',
                  hour: '2-digit',
                  minute: '2-digit',
                  hour12: false
                });
                const timeParts = formatter.formatToParts(today);
                const curHour = timeParts.find(p => p.type === 'hour')?.value || '00';
                const curMin = timeParts.find(p => p.type === 'minute')?.value || '00';
                const curTimeStr = `${curHour}:${curMin}`;

                roundDate = parsedClose.slice(0, 10);
                openTime = getBangkokISOString(today, curTimeStr);
                closeTime = parsedClose;

                const closeParts = parsedClose.split('T');
                if (closeParts.length > 1) {
                  closeTimeStr = closeParts[1].substring(0, 5);
                }
              } else {
                const parsedOpen = parseThaiOrWesternDateTimeToBangkokISO(lines[1], templateOpenTime);
                const parsedClose = parseThaiOrWesternDateTimeToBangkokISO(lines[2], templateCloseTime);
                if (!parsedOpen || !parsedClose) {
                  await sendLineReply(replyToken, `❌ รูปแบบวันเวลาเปิดหรือปิดไม่ถูกต้อง (ตัวอย่าง: 15-7-69/08.00 และ 16-7-69/15.00)`);
                  continue;
                }

                roundDate = parsedClose.slice(0, 10);
                openTime = parsedOpen;
                closeTime = parsedClose;

                const closeParts = parsedClose.split('T');
                if (closeParts.length > 1) {
                  closeTimeStr = closeParts[1].substring(0, 5);
                }
              }

              const deleteBeforeMinutes = template ? template.delete_before_minutes : (targetType === 'thai' || targetType === 'lao' ? 30 : 1);
              const deleteAfterSubmitMinutes = template ? template.delete_after_submit_minutes : (targetType === 'thai' || targetType === 'lao' ? 120 : 0);
              const notifyCloseToGroups = template ? template.notify_close_to_groups : (targetType === 'lao');
              const currencySymbol = template ? template.currency_symbol : '฿';
              const currencyName = template ? template.currency_name : 'บาท';

              const lotteryNames: Record<string, string> = {
                thai: 'หวยไทย',
                lao: 'หวยลาว',
                hanoi: 'หวยฮานอย',
                stock: 'หวยหุ้น'
              };
              const lotteryName = lotteryNames[targetType] || targetType;

              let setPrices = DEFAULT_SET_PRICES_BY_TYPE[targetType] || {};
              if (template && template.set_prices) {
                setPrices = { ...setPrices, ...template.set_prices };
              }

              // Insert round
              const { data: round, error: roundError } = await supabase
                .from('lottery_rounds')
                .insert({
                  dealer_id: dealerId,
                  lottery_type: targetType,
                  lottery_name: lotteryName,
                  round_date: roundDate,
                  open_time: openTime,
                  close_time: closeTime,
                  delete_before_minutes: deleteBeforeMinutes,
                  delete_after_submit_minutes: deleteAfterSubmitMinutes,
                  currency_symbol: currencySymbol,
                  currency_name: currencyName,
                  notify_close_to_groups: notifyCloseToGroups,
                  is_active: true,
                  status: 'open',
                  set_prices: setPrices,
                  inactive_message: DEFAULT_INACTIVE_ROUND_MESSAGE
                })
                .select()
                .single();

              if (roundError) {
                await sendLineReply(replyToken, `❌ ไม่สามารถสร้างงวดได้: ${roundError.message}`);
                continue;
              }

              // Create type limits
              const defaultLimits = DEFAULT_LIMITS_BY_TYPE[targetType] || {};
              let finalLimits = { ...defaultLimits };
              if (template && template.type_limits) {
                finalLimits = { ...finalLimits, ...template.type_limits };
              }

              const typeLimitsData = Object.entries(finalLimits).map(([betType, maxAmount]) => {
                const specificTime = template?.type_close_times?.[betType];
                let typeCloseTime = null;
                if (specificTime) {
                  typeCloseTime = getBangkokISOString(today, specificTime);
                }
                const closeBehavior = template?.type_close_time_behaviors?.[betType] || 'close_immediately';

                return {
                  round_id: round.id,
                  bet_type: betType,
                  max_per_number: maxAmount,
                  payout_rate: 0,
                  close_time: typeCloseTime,
                  close_time_behavior: closeBehavior
                };
              });

              const { error: limitsError } = await supabase
                .from('type_limits')
                .insert(typeLimitsData);

              if (limitsError) {
                await sendLineReply(replyToken, `⚠️ สร้างงวดสำเร็จ แต่เกิดข้อผิดพลาดในการสร้างวงเงินอั้น: ${limitsError.message}`);
                continue;
              }

              const formattedThaiDate = formatToThaiBudDate(roundDate);
              await sendLineReply(
                replyToken, 
                `✅ สร้างงวดหวย ${lotteryName} เรียบร้อยแล้ว!\n📅 งวดวันที่: ${formattedThaiDate}\n⏰ ปิดรับแทง: ${closeTimeStr}\n✍️ สามารถพิมพ์คำสั่ง /เริ่มขาย เพื่อประกาศเปิดรับแทงไปยังทุกกลุ่มได้ค่ะ`
              );
              continue;
            }

            // ─── COMMAND: /ปิด (Close Round) ───
            if (text === '/ปิด') {
              if (showOwnOnly) {
                await sendLineReply(replyToken, `❌ สมาชิกไม่มีสิทธิ์ปิดรับหรือเปิดรับได้`);
                continue;
              }

              if (!groupLink || !groupLink.dealer_id || !groupLink.lottery_type) {
                await sendLineReply(replyToken, `❌ คำสั่ง /ปิด ใช้ได้เฉพาะในกลุ่มที่ผูกกับเจ้ามือและระบุประเภทหวยแล้วเท่านั้นค่ะ`);
                continue;
              }

              const targetDealerId = groupLink.dealer_id;
              const targetLotteryType = groupLink.lottery_type;

              // Find open round, or a closed/announced round with temp_open_member_id set
              const { data: openRound } = await supabase
                .from('lottery_rounds')
                .select('*')
                .eq('dealer_id', targetDealerId)
                .eq('lottery_type', targetLotteryType)
                .in('status', ['open', 'closed', 'announced'])
                .is('dealer_deleted_at', null)
                .is('audit_locked_at', null)
                .order('created_at', { ascending: false })
                .limit(1)
                .maybeSingle();

              if (!openRound) {
                await sendLineReply(replyToken, `❌ ไม่มีงวดหวย ${targetLotteryType.toUpperCase()} ที่เปิดรับอยู่ในขณะนี้`);
                continue;
              }

              // If round is closed/announced and has no temp_open_member_id or temp_open_members, nothing to close
              const hasTempOpenMembers = openRound.temp_open_members && Object.keys(openRound.temp_open_members).length > 0;
              if (openRound.status !== 'open' && !openRound.temp_open_member_id && !hasTempOpenMembers) {
                await sendLineReply(replyToken, `❌ ไม่มีงวดหวย ${targetLotteryType.toUpperCase()} ที่เปิดรับอยู่ในขณะนี้`);
                continue;
              }

              const wasAnnounced = openRound.is_result_announced;

              const { error: closeErr } = await supabase
                .from('lottery_rounds')
                .update({ status: 'closed', temp_open_member_id: null, temp_open_expires_at: null, temp_open_members: {}, updated_at: new Date().toISOString() })
                .eq('id', openRound.id)
                .eq('dealer_id', targetDealerId);

              if (closeErr) {
                await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาด: ${closeErr.message}`);
                continue;
              }

              // If round was already announced, recalculate winners with the new submissions
              if (wasAnnounced) {
                // Reset previous winners
                await supabase
                  .from('submissions')
                  .update({ is_winner: false, prize_amount: 0 })
                  .eq('round_id', openRound.id)
                  .eq('is_deleted', false);

                // Recalculate winners (use Malay cumulative RPC for Malaysia 4D rounds)
                const closeWinnerRpc = isMalayLotteryType(targetLotteryType) ? 'calculate_malay_round_winners' : 'calculate_round_winners';
                const { error: rpcErr } = await supabase
                  .rpc(closeWinnerRpc, { p_round_id: openRound.id });

                if (rpcErr) {
                  console.error('Error recalculating winners after /ปิด:', JSON.stringify(rpcErr));
                }

                // Re-apply billing
                try {
                  const { data: dealerSubs } = await supabase
                    .from('dealer_subscriptions')
                    .select('billing_model, subscription_packages(billing_model, profit_percentage_rate)')
                    .eq('dealer_id', openRound.dealer_id)
                    .in('status', ['active', 'trial'])
                    .order('created_at', { ascending: false })
                    .limit(1);

                  const dealerSub = dealerSubs?.[0];
                  const billingModel = dealerSub?.subscription_packages?.billing_model || dealerSub?.billing_model;

                  if (billingModel === 'profit_percentage') {
                    const previousPending = openRound.charged_credit_amount || 0;
                    await deductProfitBasedCreditDeno(openRound.dealer_id, openRound.id, previousPending);
                  } else {
                    const previouslyCharged = openRound.charged_credit_amount || 0;
                    await deductAdditionalCreditForRoundDeno(openRound.dealer_id, openRound.id, previouslyCharged);
                  }
                } catch (billingErr) {
                  console.error('Billing recalculation failed after /ปิด:', billingErr);
                }
              }

              // Build Flex Message for closing announcement
              const closeFlexMessage = buildCloseFlexMessage(openRound);

              // Strictly send ONLY to active groups bound to THIS dealer AND THIS lottery_type
              const { data: allGroups } = await supabase
                .from('line_groups')
                .select('line_group_id, dealer_id, lottery_type')
                .eq('dealer_id', targetDealerId)
                .eq('lottery_type', targetLotteryType)
                .eq('is_active', true);

              const pushedGroupIds = new Set<string>([groupId]);
              if (allGroups && allGroups.length > 0) {
                for (const g of allGroups) {
                  if (
                    !g.line_group_id ||
                    pushedGroupIds.has(g.line_group_id) ||
                    g.dealer_id !== targetDealerId ||
                    g.lottery_type !== targetLotteryType
                  ) {
                    continue;
                  }
                  pushedGroupIds.add(g.line_group_id);
                  try {
                    await sendLinePush(g.line_group_id, closeFlexMessage);
                  } catch (e) {
                    console.error(`Failed to push close message to group ${g.line_group_id}:`, e);
                  }
                }
              }

              // Reply to the current group
              await sendLineReply(replyToken, closeFlexMessage);
              continue;
            }

            // ─── COMMAND: /เปิด (Re-open Round) or /เปิด [member_code] (Temp open for specific member) ───
            if (text === '/เปิด' || text.startsWith('/เปิด ')) {
              if (showOwnOnly) {
                await sendLineReply(replyToken, `❌ สมาชิกไม่มีสิทธิ์ปิดรับหรือเปิดรับได้`);
                continue;
              }

              const openParam = text.substring('/เปิด'.length).trim();

              // Find the most recent closed or announced round for this lottery type
              const { data: closedRound } = await supabase
                .from('lottery_rounds')
                .select('*')
                .eq('dealer_id', dealerId)
                .eq('lottery_type', groupLink.lottery_type)
                .in('status', ['closed', 'announced'])
                .is('dealer_deleted_at', null)
        .is('audit_locked_at', null)
                .order('created_at', { ascending: false })
                .limit(1)
                .maybeSingle();

              if (!closedRound) {
                await sendLineReply(replyToken, `❌ ไม่มีงวดหวย ${groupLink.lottery_type.toUpperCase()} ที่ปิดรับอยู่ในขณะนี้`);
                continue;
              }

              // /เปิด (no param): block if already announced
              // /เปิด [member_code]: allow even if announced (for late submissions)
              if (!openParam && closedRound.is_result_announced) {
                await sendLineReply(replyToken, `❌ ไม่สามารถเปิดรับแทงได้ เพราะงวดนี้ประกาศผลรางวัลไปแล้ว`);
                continue;
              }

              // If no parameter, re-open for everyone (original behavior)
              if (!openParam) {
                const { error: openErr } = await supabase
                  .from('lottery_rounds')
                  .update({ status: 'open', temp_open_member_id: null, temp_open_expires_at: null, updated_at: new Date().toISOString() })
                  .eq('id', closedRound.id);

                if (openErr) {
                  await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาด: ${openErr.message}`);
                  continue;
                }

                await sendLineReply(replyToken, `✅ เปิดรับแทง ${closedRound.lottery_name || groupLink.lottery_type.toUpperCase()} งวดวันที่ ${getRoundDisplayDate(closedRound, false)} เรียบร้อยแล้ว`);
                continue;
              }

              // /เปิด [member_code] — temp open for a specific member only
              // Look up member by member_code
              const { data: memberProfile } = await supabase
                .from('profiles')
                .select('id, full_name, member_code')
                .eq('member_code', openParam)
                .maybeSingle();

              if (!memberProfile) {
                await sendLineReply(replyToken, `❌ ไม่พบสมาชิกที่มีรหัส ${openParam}`);
                continue;
              }

              // Verify this member belongs to this dealer
              const { data: membershipCheck } = await supabase
                .from('user_dealer_memberships')
                .select('id, status')
                .eq('user_id', memberProfile.id)
                .eq('dealer_id', dealerId)
                .maybeSingle();

              if (!membershipCheck || membershipCheck.status !== 'active') {
                await sendLineReply(replyToken, `❌ สมาชิก ${memberProfile.full_name} (รหัส ${openParam}) ไม่ได้เป็นสมาชิกที่ใช้งานอยู่กับเจ้ามือค่ะ`);
                continue;
              }

              // Set temp_open_member_id and temp_open_members on the round (keep status as 'closed')
              const existingMembersMap = { ...(closedRound.temp_open_members || {}) };
              existingMembersMap[memberProfile.id] = {
                expires_at: null,
                granted_at: new Date().toISOString(),
                duration_minutes: null,
                member_name: memberProfile.full_name,
                member_code: memberProfile.member_code
              };
              const { error: tempOpenErr } = await supabase
                .from('lottery_rounds')
                .update({
                  temp_open_member_id: memberProfile.id,
                  temp_open_expires_at: null,
                  temp_open_members: existingMembersMap,
                  updated_at: new Date().toISOString()
                })
                .eq('id', closedRound.id);

              if (tempOpenErr) {
                await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาด: ${tempOpenErr.message}`);
                continue;
              }

              const wasAnnouncedMsg = closedRound.is_result_announced ? `\n⚠️ งวดนี้ประกาศผลแล้ว เมื่อกด /ปิด ระบบจะคำนวณผู้ชนะใหม่อัตโนมัติ` : '';
              await sendLineReply(replyToken, `✅ เปิดให้สมาชิก ${memberProfile.full_name} (รหัส ${openParam}) ส่งเลขได้ชั่วคราว\nงวดวันที่ ${getRoundDisplayDate(closedRound, false)}\nℹ️ สมาชิกคนอื่นยังไม่สามารถส่งเลขได้\nพิมพ์ /ปิด เพื่อปิดรับทุกคน หรือ /เปิด เพื่อเปิดให้ทุกคน${wasAnnouncedMsg}`);
              continue;
            }

            // ─── COMMAND: /เริ่มขาย (Start Selling / Announce Round) ───
            if (text === '/เริ่มขาย') {
              if (showOwnOnly) {
                await sendLineReply(replyToken, `❌ คุณไม่มีสิทธิ์ใช้งานคำสั่งนี้`);
                continue;
              }

              const { data: openRound } = await supabase
                .from('lottery_rounds')
                .select('*')
                .eq('dealer_id', dealerId)
                .eq('lottery_type', groupLink.lottery_type)
                .eq('status', 'open')
                .order('created_at', { ascending: false })
                .limit(1)
                .maybeSingle();

              if (!openRound) {
                await sendLineReply(replyToken, `❌ ไม่มีงวดหวย ${groupLink.lottery_type.toUpperCase()} ที่กำลังเปิดรับแทงอยู่ในขณะนี้`);
                continue;
              }

              let closeTimeStr = '';
              if (openRound.close_time) {
                try {
                  const dateObj = new Date(openRound.close_time);
                  const displayDate = getRoundDisplayDate(openRound, false);
                  const timeStr = dateObj.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' }) + ' น.';
                  closeTimeStr = `${displayDate} เวลา ${timeStr}`;
                } catch (e) {
                  closeTimeStr = 'เวลาปิดรับที่งวดหวยกำหนด';
                }
              } else {
                closeTimeStr = 'เวลาปิดรับที่งวดหวยกำหนด';
              }

              let announceMsg = `📢 เปิดรับแทง: ${openRound.lottery_name || groupLink.lottery_type.toUpperCase()}\n`;
              announceMsg += `📅 งวดวันที่: ${getRoundDisplayDate(openRound, false)}\n`;
              announceMsg += `--------------------------\n`;
              announceMsg += `⚠️ ตัวปิดติดมาจ่ายครึ่ง ตัวไหนมามากเกินไป คืนได้ตลอดเวลา\n`;
              announceMsg += `✍️ ได้เสียกันตามที่บอทรับมา ตรวจสอบและยกเลิกได้ตามเวลา\n`;
              announceMsg += `⏰ เปิดรับแทงตั้งแต่บัดนี้ จนถึง ${closeTimeStr}\n`;
              announceMsg += `--------------------------\n`;
              announceMsg += `🎉 ขอให้ทุกท่านโชคดีมีชัยกับการเสี่ยงดวงครั้งนี้กันทุกคน`;

              // Send to ALL groups linked to this dealer with same lottery type
              const { data: allGroups } = await supabase
                .from('line_groups')
                .select('line_group_id')
                .eq('dealer_id', dealerId)
                .eq('lottery_type', groupLink.lottery_type)
                .eq('is_active', true);

              if (allGroups && allGroups.length > 0) {
                for (const g of allGroups) {
                  if (g.line_group_id === groupId) {
                    // For the current group, we reply directly
                    continue;
                  }
                  try {
                    await sendLinePush(g.line_group_id, announceMsg);
                  } catch (e) {
                    console.error(`Failed to push announce message to group ${g.line_group_id}:`, e);
                  }
                }
              }

              // Reply to the current group
              await sendLineReply(replyToken, announceMsg);
              continue;
            }

            // ─── COMMAND: /แจ้งผล ───
            if (text.startsWith('/แจ้งผล')) {
              if (showOwnOnly) {
                await sendLineReply(replyToken, `❌ คุณไม่มีสิทธิ์ใช้งานคำสั่งนี้`);
                continue;
              }

              const rawAnnounceParam = text.substring('/แจ้งผล'.length).trim();
              const { cleaned: param, sessionNumber: requestedAnnounceSession } = extractSessionNumber(rawAnnounceParam);
              let activeRound: any = null;

              if (param !== "" || requestedAnnounceSession) {
                const dateStr = param !== "" ? parseRoundDateParam(param) : getRoundBkkDateStr({ close_time: new Date().toISOString() });
                if (!dateStr) {
                  await sendLineReply(replyToken, `❌ รูปแบบระบุงวดหวยไม่ถูกต้อง\nกรุณาระบุในรูปแบบ /แจ้งผล [วัน]-[เดือน]-[ปี] [#รอบ]\nตัวอย่างเช่น:\n- /แจ้งผล 10-05-2026\n- /แจ้งผล 10-05-69 #1\n- /แจ้งผล #1`);
                  continue;
                }

                const { data: recentRounds } = await supabase
                  .from('lottery_rounds')
                  .select('*')
                  .eq('dealer_id', dealerId)
                  .eq('lottery_type', groupLink.lottery_type)
                  .order('created_at', { ascending: false })
                  .limit(30);

                const targetRound = findRoundByDate(recentRounds || [], dateStr, requestedAnnounceSession);

                if (!targetRound || !targetRound.is_result_announced || (targetRound.status !== 'announced' && targetRound.status !== 'closed')) {
                  await sendLineReply(replyToken, `❌ ไม่มีงวดหวยที่ท่านต้องการให้แจ้งผล`);
                  continue;
                }

                activeRound = targetRound;
              } else {
                const { data: latestRound } = await supabase
                  .from('lottery_rounds')
                  .select('*')
                  .eq('dealer_id', dealerId)
                  .eq('lottery_type', groupLink.lottery_type)
                  .in('status', ['open', 'closed', 'announced'])
                  .order('created_at', { ascending: false })
                  .limit(1)
                  .maybeSingle();

                if (!latestRound) {
                  await sendLineReply(replyToken, `❌ ไม่มีงวดที่กำลังเปิดรับแทงหรือกำลังตรวจผลสำหรับหวยประเภท ${groupLink.lottery_type.toUpperCase()}`);
                  continue;
                }

                if (!latestRound.is_result_announced || (latestRound.status !== 'announced' && latestRound.status !== 'closed')) {
                  await sendLineReply(replyToken, `❌ ไม่สามารถแจ้งผลได้ เนื่องจากงวดนี้ยังไม่ได้ประกาศผลรางวัล`);
                  continue;
                }

                activeRound = latestRound;
              }

              // Fetch all active groups linked to this dealer with the same lottery type
              const { data: allGroups, error: groupsErr } = await supabase
                .from('line_groups')
                .select('line_group_id')
                .eq('dealer_id', dealerId)
                .eq('lottery_type', activeRound.lottery_type)
                .eq('is_active', true);

              if (groupsErr) {
                await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาดในการดึงข้อมูลกลุ่มไลน์: ${groupsErr.message}`);
                continue;
              }

              if (!allGroups || allGroups.length === 0) {
                await sendLineReply(replyToken, `👥 ไม่พบกลุ่มไลน์ที่ผูกกับประเภทหวยนี้`);
                continue;
              }

              // Pre-fetch all managers for this dealer
              const { data: managerData } = await supabase
                .from('line_managers')
                .select('*')
                .eq('dealer_id', dealerId)
                .eq('is_active', true);
              console.log('[แจ้งผล] line_managers schema sample=', JSON.stringify((managerData || []).slice(0,1)));
              const managerLineUserIds = new Set((managerData || []).map((m: any) => m.line_user_id));

              let currentGroupProcessed = false;
              const groupList = (allGroups || []).map((g: any) => g.line_group_id?.slice(-6)).join(', ');
              console.log(`[แจ้งผล] allGroups=${allGroups.length} groups=[${groupList}] managerLineIds=${[...managerLineUserIds].join(',')}`);
              const roundNumberLimits = activeRound.winning_numbers
                ? await fetchActiveNumberLimits(activeRound.id)
                : [];

              // Loop through each group to calculate and broadcast results
              for (const g of allGroups) {
                const targetGroupId = g.line_group_id;

                // 1. Fetch member user IDs for this specific group
                const { data: groupMembers, error: memErr } = await supabase
                  .from('line_group_members')
                  .select('user_id, line_user_id, display_name')
                  .eq('line_group_id', targetGroupId);

                if (memErr) {
                  console.error(`[แจ้งผล] SKIP group=${targetGroupId} reason=memError msg=${memErr.message}`);
                  if (targetGroupId === groupId) {
                    await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาดในการดึงข้อมูลสมาชิกในกลุ่ม: ${memErr.message}`);
                    currentGroupProcessed = true;
                  }
                  continue;
                }

                // Filter out managers from line_managers table
                const nonManagerMembers = (groupMembers || [])
                  .filter((m: any) => !managerLineUserIds.has(m.line_user_id));
                const memberUserIds = nonManagerMembers
                  .map((m: any) => m.user_id)
                  .filter(Boolean);
                const managerNames = (groupMembers || [])
                  .filter((m: any) => managerLineUserIds.has(m.line_user_id))
                  .map((m: any) => m.display_name || m.line_user_id);
                console.log(`[แจ้งผล] group=${targetGroupId} total=${groupMembers?.length || 0} managers=[${managerNames.join(',')}] members=${memberUserIds.length}`);
                if (memberUserIds.length === 0) {
                  console.log(`[แจ้งผล] SKIP group=${targetGroupId} reason=noMembersAfterFilter`);
                  if (targetGroupId === groupId) {
                    await sendLineReply(replyToken, `👥 ไม่มีรายการส่งเลขในกลุ่มนี้สำหรับงวดนี้ค่ะ`);
                    currentGroupProcessed = true;
                  }
                  continue;
                }

                // 2. Fetch submissions for these group members in this round
                let submissions = [];
                let subErr = null;
                try {
                  const allSubs = await fetchAllSubmissions(activeRound.id);
                  const memberSet = new Set(memberUserIds);
                  submissions = allSubs.filter(s => memberSet.has(s.user_id));
                } catch (err) {
                  subErr = err;
                }

                if (subErr) {
                  console.error(`[แจ้งผล] SKIP group=${targetGroupId} reason=subError msg=${subErr.message}`);
                  if (targetGroupId === groupId) {
                    await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาดในการดึงข้อมูลยอดรับ: ${subErr.message}`);
                    currentGroupProcessed = true;
                  }
                  continue;
                }

                console.log(`[แจ้งผล] group=${targetGroupId} members=${memberUserIds.length} submissions=${submissions?.length || 0}`);

                if (!submissions || submissions.length === 0) {
                  console.log(`[แจ้งผล] SKIP group=${targetGroupId} reason=noSubmissions`);
                  if (targetGroupId === groupId) {
                    await sendLineReply(replyToken, `👥 ไม่มีรายการส่งเลขในกลุ่มนี้สำหรับงวดนี้ค่ะ`);
                    currentGroupProcessed = true;
                  }
                  continue;
                }

                // 3. Group by user (calculate win same as admin view)
                const userSummaries: Record<string, {
                  userId: string;
                  totalBet: number;
                  totalCommission: number;
                  totalWin: number;
                  winCount: number;
                }> = {};

                const setPrice = activeRound?.set_prices?.['4_top'] || 120;
                const isAnnounced = !!activeRound.winning_numbers;

                submissions.forEach((sub: any) => {
                  const userId = sub.user_id;
                  if (!userId) return;

                  const amt = Number(sub.amount || 0);
                  const comm = Number(sub.commission_amount || 0);

                  // Calculate win same as admin view
                  let win = 0;
                  if (isAnnounced) {
                    if (sub.is_winner) {
                      if (sub.bet_type === '4_set' || sub.bet_type === '4_top') {
                        win = sub.prize_amount != null ? Number(sub.prize_amount) : 0;
                      } else {
                        win = sub.prize_amount != null ? Number(sub.prize_amount) : 0;
                      }
                    }
                    // Fallback when DB prize_amount is missing or zero
                    if (win === 0) {
                      const winResult = checkTransferWin(
                        sub.bet_type,
                        sub.numbers,
                        activeRound.winning_numbers,
                        activeRound.lottery_type,
                        amt,
                        setPrice,
                        DEFAULT_4_SET_SETTINGS.prizes
                      );
                      if (winResult.wins) {
                        win = calculateFallbackSubmissionWin({
                          sub,
                          basePayout: winResult.payout,
                          numberLimits: roundNumberLimits
                        });
                      }
                    }
                  }

                  if (!userSummaries[userId]) {
                    userSummaries[userId] = {
                      userId,
                      totalBet: 0,
                      totalCommission: 0,
                      totalWin: 0,
                      winCount: 0
                    };
                  }
                  userSummaries[userId].totalBet += amt;
                  userSummaries[userId].totalCommission += comm;
                  userSummaries[userId].totalWin += win;
                  if (win > 0 || sub.is_winner) {
                    userSummaries[userId].winCount++;
                  }
                });

                const userIds = Object.keys(userSummaries);
                const profilesMap: Record<string, string> = {};

                if (userIds.length > 0) {
                  const { data: profiles } = await supabase
                    .from('profiles')
                    .select('id, full_name')
                    .in('id', userIds);
                  (profiles || []).forEach((p: any) => {
                    profilesMap[p.id] = p.full_name || 'ไม่ระบุชื่อ';
                  });
                }

                // Sort user summaries by total bet descending
                const sortedUserSummaries = Object.values(userSummaries).sort((a, b) => {
                  if (b.totalBet !== a.totalBet) {
                    return b.totalBet - a.totalBet;
                  }
                  const netA = a.totalWin - (a.totalBet - a.totalCommission);
                  const netB = b.totalWin - (b.totalBet - b.totalCommission);
                  return netB - netA;
                });

                const winNumStr = formatWinningNumbersForDisplay(activeRound.winning_numbers, activeRound.lottery_type);

                // Generate Flex bubble for each user
                const bubbles = sortedUserSummaries.map((u) => {
                  const userName = profilesMap[u.userId] || 'ไม่ระบุชื่อ';
                  const roundedBet = Math.round(u.totalBet);
                  const roundedComm = Math.round(u.totalCommission);
                  const roundedRemaining = roundedBet - roundedComm;
                  const roundedWin = Math.round(u.totalWin);
                  const net = Math.round(u.totalWin) - (Math.round(u.totalBet) - Math.round(u.totalCommission));
                  const roundedNet = Math.round(net);

                  let netLabel = '';
                  let netColor = '#888888';
                  if (roundedNet > 0) {
                    netLabel = `ต้องเก็บ ฿${roundedNet.toLocaleString('th-TH')}`;
                    netColor = '#10b981'; // Green
                  } else if (roundedNet < 0) {
                    netLabel = `ต้องจ่าย ฿${Math.abs(roundedNet).toLocaleString('th-TH')}`;
                    netColor = '#ef4444'; // Red
                  } else {
                    netLabel = 'เสมอ';
                    netColor = '#94a3b8';
                  }

                  return buildMemberResultFlexBubble({
                    roundDisplayDate: getRoundDisplayDate(activeRound, false),
                    lotteryTypeLabel: LOTTERY_TYPE_NAMES[activeRound.lottery_type] || activeRound.lottery_type.toUpperCase(),
                    winNumStr,
                    userName,
                    roundedBet,
                    roundedComm,
                    roundedRemaining,
                    roundedWin,
                    winCount: u.winCount,
                    netLabel,
                    netColor
                  });
                });

                // Calculate group totals
                let groupTotalBet = 0;
                let groupTotalComm = 0;
                let groupTotalWin = 0;
                let groupWinnerMemberCount = 0;
                let groupTotalWinItemsCount = 0;

                for (const u of sortedUserSummaries) {
                  groupTotalBet += u.totalBet;
                  groupTotalComm += u.totalCommission;
                  groupTotalWin += u.totalWin;
                  groupTotalWinItemsCount += (u.winCount || 0);
                  if (u.totalWin > 0) {
                    groupWinnerMemberCount++;
                  }
                }
                const netToPay = groupTotalBet - groupTotalComm - groupTotalWin;
                const groupNetLabel = netToPay > 0 
                  ? `สมาชิกต้องจ่ายเภา: ฿${Math.round(netToPay).toLocaleString('th-TH')}` 
                  : (netToPay < 0 ? `เภาต้องจ่ายสมาชิก: ฿${Math.abs(Math.round(netToPay)).toLocaleString('th-TH')}` : 'เสมอ');

                let groupSummaryText = `📊 สรุปผลได้เสีย: ${activeRound.lottery_name || activeRound.lottery_type.toUpperCase()}\n` +
                  `📅 งวดวันที่: ${getRoundDisplayDate(activeRound, false)}\n` +
                  `🏆 ผลรางวัล: ${winNumStr || 'ยังไม่ระบุ'}\n`;

                if (sortedUserSummaries.length > 0) {
                  sortedUserSummaries.forEach((u) => {
                    const userName = profilesMap[u.userId] || 'ไม่ระบุชื่อ';
                    const roundedBet = Math.round(u.totalBet);
                    const roundedComm = Math.round(u.totalCommission);
                    const roundedRemaining = roundedBet - roundedComm;
                    const roundedWin = Math.round(u.totalWin);

                    groupSummaryText += `----------------------------------\n` +
                      `👤 คุณ ${userName}\n` +
                      `💰 ยอดแทงรวม: ฿${roundedBet.toLocaleString('th-TH')}\n` +
                      `💸 ค่าคอมรวม: ฿${roundedComm.toLocaleString('th-TH')}\n` +
                      `💵 ยอดเหลือสุทธิ: ฿${roundedRemaining.toLocaleString('th-TH')}\n` +
                      `🎉 ถูกรางวัลรวม: ฿${roundedWin.toLocaleString('th-TH')}\n`;
                  });
                }

                groupSummaryText += `----------------------------------\n` +
                  `📝 สรุปยอดได้เสียสุทธิ:\n👉 ${groupNetLabel}\n` +
                  `👥 ถูกรางวัล: ${groupTotalWinItemsCount} รายการ`;

                const altSummaryText = groupSummaryText.trim().length > 390 
                  ? groupSummaryText.trim().slice(0, 387) + '...' 
                  : groupSummaryText.trim();

                // Send in chunks of 3 to stay safely under LINE LIFF payload size limits
                const carouselMessages: any[] = [];
                const chunkSize = 3;
                for (let i = 0; i < bubbles.length; i += chunkSize) {
                  const chunk = bubbles.slice(i, i + chunkSize);
                  carouselMessages.push({
                    "type": "flex",
                    "altText": altSummaryText,
                    "contents": {
                      "type": "carousel",
                      "contents": chunk
                    }
                  });
                }

                if (targetGroupId === groupId) {
                  await sendLineReply(replyToken, carouselMessages.slice(0, 5));
                  currentGroupProcessed = true;

                  const toPush = carouselMessages.slice(5);
                  for (const msg of toPush) {
                    try {
                      await sendLinePush(targetGroupId, msg, dealerId);
                    } catch (pushErr) {
                      console.error(`Failed to push overflow results to group ${targetGroupId}:`, pushErr);
                    }
                  }
                } else {
                  console.log(`[แจ้งผล] pushing ${carouselMessages.length} messages to group=${targetGroupId}`);
                  for (const msg of carouselMessages) {
                    try {
                      await sendLinePush(targetGroupId, msg, dealerId);
                      console.log(`[แจ้งผล] push success to group=${targetGroupId}`);
                    } catch (pushErr) {
                      console.error(`Failed to push results message to group ${targetGroupId}:`, pushErr);
                    }
                  }
                }
              }

              if (!currentGroupProcessed) {
                await sendLineReply(replyToken, `👥 ไม่มีรายการส่งเลขในกลุ่มนี้สำหรับงวดนี้ค่ะ`);
              }
              continue;
            }

            // ─── COMMAND: /กำไร ───
            if (text.startsWith('/กำไร')) {
              if (!permissions.can_view_total) {
                await sendLineReply(replyToken, `❌ คุณไม่มีสิทธิ์เข้าถึงรายงานสรุปกำไร/ขาดทุน`);
                continue;
              }

              const param = text.substring('/กำไร'.length).trim().toLowerCase();

              const TYPE_MAP: Record<string, string> = {
                'ไทย': 'thai', 'thai': 'thai',
                'ลาว': 'lao', 'lao': 'lao',
                'ฮานอย': 'hanoi', 'hanoi': 'hanoi',
                'หุ้น': 'stock', 'stock': 'stock',
                'ยี่กี': 'yeekee', 'yeekee': 'yeekee',
                'อื่นๆ': 'other', 'other': 'other'
              };

              let filterLotteryType: string | null = null;
              let filterTime: string | null = null;
              let isValidFilter = true;

              const parts = param.split(/\s+/).filter(Boolean);
              for (const part of parts) {
                if (TYPE_MAP[part]) {
                  filterLotteryType = TYPE_MAP[part];
                } else if (part === 'w' || part === 'm' || parseMonthYearParam(part) !== null) {
                  filterTime = part;
                } else {
                  isValidFilter = false;
                }
              }

              let startDate: string | null = null;
              let endDate: string | null = null;
              let rangeText = 'ทั้งหมด';

              const THAI_MONTH_NAMES = [
                "มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน",
                "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"
              ];

              if (filterTime === 'm') {
                const nowBangkok = new Date(Date.now() + 7 * 60 * 60 * 1000);
                const year = nowBangkok.getUTCFullYear();
                const month = nowBangkok.getUTCMonth(); // 0-11
                rangeText = `เดือน${THAI_MONTH_NAMES[month]} ${year + 543}`;
                const firstDay = new Date(Date.UTC(year, month, 1));
                const lastDay = new Date(Date.UTC(year, month + 1, 0));
                startDate = `${firstDay.getUTCFullYear()}-${String(firstDay.getUTCMonth() + 1).padStart(2, '0')}-${String(firstDay.getUTCDate()).padStart(2, '0')}`;
                endDate = `${lastDay.getUTCFullYear()}-${String(lastDay.getUTCMonth() + 1).padStart(2, '0')}-${String(lastDay.getUTCDate()).padStart(2, '0')}`;
              } else if (filterTime === 'w') {
                rangeText = 'สัปดาห์ที่ผ่านมา';
                const nowBangkok = new Date(Date.now() + 7 * 60 * 60 * 1000);
                const day = nowBangkok.getUTCDay(); // 0 (Sun) to 6 (Sat)
                const dayOffset = day === 0 ? 6 : day - 1; // days since Monday
                const monday = new Date(nowBangkok.getTime() - dayOffset * 24 * 60 * 60 * 1000);
                const sunday = new Date(monday.getTime() + 6 * 24 * 60 * 60 * 1000);
                startDate = `${monday.getUTCFullYear()}-${String(monday.getUTCMonth() + 1).padStart(2, '0')}-${String(monday.getUTCDate()).padStart(2, '0')}`;
                endDate = `${sunday.getUTCFullYear()}-${String(sunday.getUTCMonth() + 1).padStart(2, '0')}-${String(sunday.getUTCDate()).padStart(2, '0')}`;
              } else if (filterTime != null) {
                const parsed = parseMonthYearParam(filterTime);
                if (parsed) {
                  const { month, year } = parsed;
                  rangeText = `เดือน${THAI_MONTH_NAMES[month - 1]} ${year + 543}`;
                  const firstDay = new Date(Date.UTC(year, month - 1, 1));
                  const lastDay = new Date(Date.UTC(year, month, 0));
                  startDate = `${firstDay.getUTCFullYear()}-${String(firstDay.getUTCMonth() + 1).padStart(2, '0')}-${String(firstDay.getUTCDate()).padStart(2, '0')}`;
                  endDate = `${lastDay.getUTCFullYear()}-${String(lastDay.getUTCMonth() + 1).padStart(2, '0')}-${String(lastDay.getUTCDate()).padStart(2, '0')}`;
                } else {
                  isValidFilter = false;
                }
              }

              if (!isValidFilter) {
                await sendLineReply(replyToken, `❌ รูปแบบคำสั่งไม่ถูกต้อง\n\nคำสั่งที่รองรับ:\n• /กำไร [หวย] - ดูประวัติกำไรทั้งหมด\n• /กำไร [หวย] m - ดูกำไรเดือนปัจจุบัน\n• /กำไร [หวย] w - ดูกำไรสัปดาห์ที่ผ่านมา\n• /กำไร [หวย] [เดือน-ปี] - เช่น /กำไร ไทย 7-26 หรือ /กำไร ลาว 7-69\n\n*หมายเหตุ: ระบุประเภทหวย เช่น ไทย, ลาว, ฮานอย, หุ้น หรือเว้นว่างเพื่อดูทุกประเภทหวย`);
                continue;
              }

              // Fetch history list from round_history
              let query = supabase
                .from('round_history')
                .select('*')
                .eq('dealer_id', dealerId);

              if (filterLotteryType) {
                query = query.eq('lottery_type', filterLotteryType);
              }

              query = query.order('created_at', { ascending: false });

              const { data: dbHistoryList, error: historyErr } = await query;

              if (historyErr) {
                console.error('Error fetching round history for bot:', historyErr);
                await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาดในการดึงข้อมูลประวัติกำไร/ขาดทุน`);
                continue;
              }

              // Fetch active announced rounds from lottery_rounds
              let roundsQuery = supabase
                .from('lottery_rounds')
                .select('*')
                .eq('dealer_id', dealerId)
                .or('status.eq.announced,is_result_announced.eq.true');

              if (filterLotteryType) {
                roundsQuery = roundsQuery.eq('lottery_type', filterLotteryType);
              }

              const { data: activeClosedRounds, error: roundsErr } = await roundsQuery;
              if (roundsErr) {
                console.error('Error fetching active closed rounds for bot:', roundsErr);
              }

              const combinedHistory = dbHistoryList ? [...dbHistoryList] : [];

              const existingRoundIds = new Set<string>();
              (dbHistoryList || []).forEach((h: any) => {
                if (h.round_id) existingRoundIds.add(h.round_id);
                if (h.id) existingRoundIds.add(h.id);
              });

              if (activeClosedRounds && activeClosedRounds.length > 0) {
                for (const round of activeClosedRounds) {
                  if (!round.is_result_announced && round.status !== 'announced') {
                    continue;
                  }
                  if (existingRoundIds.has(round.id)) {
                    continue;
                  }
                  // 1. Fetch submissions for this round
                  const { data: submissions } = await fetchAllRows(
                    (from, to) => supabase
                      .from('submissions')
                      .select('amount, commission_amount, prize_amount, is_winner, bet_type, numbers, actual_payout_percent, created_at')
                      .eq('round_id', round.id)
                      .eq('is_deleted', false)
                      .order('created_at', { ascending: false })
                      .range(from, to)
                  );

                  // 2. Fetch transfers and active number_limits for this round
                  const [{ data: transfers }, roundNumberLimits] = await Promise.all([
                    fetchAllRows(
                      (from, to) => supabase
                        .from('bet_transfers')
                        .select('*')
                        .eq('round_id', round.id)
                        .order('created_at', { ascending: false })
                        .range(from, to)
                    ),
                    fetchActiveNumberLimits(round.id)
                  ]);

                  // 3. Calculate aggregates
                  const setPrice = round.set_prices?.['4_top'] || 120;
                  const isAnnounced = round.status === 'announced' || !!round.winning_numbers;

                  let grandTotalBet = 0;
                  let grandTotalCommission = 0;
                  let grandTotalWin = 0;

                  (submissions || []).forEach((sub: any) => {
                    const amt = Number(sub.amount || 0);
                    const comm = Number(sub.commission_amount || 0);

                    let win = 0;
                    if (isAnnounced) {
                      if (sub.is_winner) {
                        if (sub.bet_type === '4_set' || sub.bet_type === '4_top') {
                          win = sub.prize_amount != null ? Number(sub.prize_amount) : 0;
                        } else {
                          win = sub.prize_amount != null ? Number(sub.prize_amount) : 0;
                        }
                      }
                      if (win === 0) {
                        const winResult = checkTransferWin(
                          sub.bet_type,
                          sub.numbers,
                          round.winning_numbers,
                          round.lottery_type,
                          amt,
                          setPrice,
                          DEFAULT_4_SET_SETTINGS.prizes
                        );
                        if (winResult.wins) {
                          win = calculateFallbackSubmissionWin({
                            sub,
                            basePayout: winResult.payout,
                            numberLimits: roundNumberLimits
                          });
                        }
                      }
                    }

                    grandTotalBet += amt;
                    grandTotalCommission += comm;
                    grandTotalWin += win;
                  });

                  // 4. Outgoing transfers calculations
                  let outgoingTotalBet = 0;
                  let outgoingTotalCommission = 0;
                  let outgoingTotalWin = 0;

                  if (transfers && transfers.length > 0) {
                    const linkedTransfers = transfers.filter((t: any) => t.is_linked && t.target_submission_id);
                    const targetSubmissionIds = linkedTransfers.map((t: any) => t.target_submission_id);

                    const upstreamSubsMap: Record<string, any> = {};
                    if (targetSubmissionIds.length > 0) {
                      const upstreamSubs: any[] = [];
                      const chunkSize = 500;
                      for (let i = 0; i < targetSubmissionIds.length; i += chunkSize) {
                        const chunk = targetSubmissionIds.slice(i, i + chunkSize);
                        const { data: chunkData } = await supabase
                          .from('submissions')
                          .select('id, is_winner, prize_amount, amount, bet_type')
                          .in('id', chunk)
                          .eq('is_deleted', false);
                        if (chunkData) {
                          upstreamSubs.push(...chunkData);
                        }
                      }

                      upstreamSubs.forEach((sub: any) => {
                        upstreamSubsMap[sub.id] = sub;
                      });
                    }

                    const targetRoundIds = linkedTransfers.map((t: any) => t.target_round_id).filter(Boolean);
                    const upstreamRoundsMap: Record<string, any> = {};
                    if (targetRoundIds.length > 0) {
                      const { data: upstreamRounds } = await supabase
                        .from('lottery_rounds')
                        .select('id, set_prices, status, is_result_announced')
                        .in('id', targetRoundIds);

                      (upstreamRounds || []).forEach((r: any) => {
                        upstreamRoundsMap[r.id] = r;
                      });
                    }

                    const uniqueUpstreamDealerIds = linkedTransfers.map((t: any) => t.upstream_dealer_id).filter(Boolean);
                    const userSettingsMap: Record<string, any> = {};
                    if (uniqueUpstreamDealerIds.length > 0) {
                      const { data: settings } = await supabase
                        .from('user_settings')
                        .select('*')
                        .eq('user_id', dealerId)
                        .in('dealer_id', uniqueUpstreamDealerIds);

                      (settings || []).forEach((s: any) => {
                        userSettingsMap[s.dealer_id] = s;
                      });
                    }

                    const externalTransfers = transfers.filter((t: any) => !t.is_linked);
                    const uniqueExternalDealerNames = externalTransfers.map((t: any) => t.target_dealer_name).filter(Boolean);
                    const connMap: Record<string, any> = {};
                    if (uniqueExternalDealerNames.length > 0) {
                      const { data: connData } = await supabase
                        .from('dealer_upstream_connections')
                        .select('upstream_name, lottery_settings')
                        .eq('dealer_id', dealerId)
                        .in('upstream_name', uniqueExternalDealerNames);

                      (connData || []).forEach((c: any) => {
                        connMap[c.upstream_name] = c;
                      });
                    }

                    const lotteryKey = round.lottery_type === 'thai' ? 'thai' : round.lottery_type === 'lao' ? 'lao' : round.lottery_type === 'hanoi' ? 'hanoi' : 'thai';

                    transfers.forEach((t: any) => {
                      const amt = Number(t.amount || 0);
                      outgoingTotalBet += amt;

                      let comm = 0;
                      let betSettings: any = null;

                      const settingsKey = getBetSettingsKey(t.bet_type, lotteryKey);
                      if (t.is_linked && t.upstream_dealer_id) {
                        const s = userSettingsMap[t.upstream_dealer_id];
                        betSettings = s?.lottery_settings?.[lotteryKey]?.[settingsKey];
                      } else if (!t.is_linked && t.target_dealer_name) {
                        const c = connMap[t.target_dealer_name];
                        betSettings = c?.lottery_settings?.[lotteryKey]?.[settingsKey];
                      }

                      if (t.bet_type === '4_set' || t.bet_type === '4_top') {
                        const setPrice = betSettings?.setPrice || round?.set_prices?.['4_top'] || 120;
                        const numSets = Math.floor(amt / setPrice);
                        const commRate = betSettings?.commission !== undefined ? betSettings.commission : (DEFAULT_4_SET_SETTINGS.commission || 25);
                        comm = numSets * commRate;
                      } else {
                        let defaultComm = DEFAULT_COMMISSIONS[t.bet_type] || 15;
                        if (lotteryKey === 'lao' || lotteryKey === 'hanoi') {
                          const LAO_DEFAULTS: Record<string, number> = {
                            'run_top': 10, 'run_bottom': 10,
                            'pak_top': 20, 'pak_bottom': 20,
                            '2_top': 20, '2_bottom': 20, '2_front': 20, '2_center': 20, '2_spread': 20, '2_run': 20,
                            '3_top': 20, '3_tod': 20, '3_bottom': 20,
                            '4_float': 20, '5_float': 20
                          };
                          defaultComm = LAO_DEFAULTS[t.bet_type] !== undefined ? LAO_DEFAULTS[t.bet_type] : 20;
                        }
                        const commissionRate = betSettings?.commission !== undefined 
                          ? betSettings.commission 
                          : defaultComm;
                        comm = amt * (commissionRate / 100);
                      }
                      outgoingTotalCommission += comm;

                      let win = 0;
                      if (isAnnounced) {
                        if (t.is_linked && t.target_submission_id) {
                          const sub = upstreamSubsMap[t.target_submission_id];
                          const upRound = upstreamRoundsMap[t.target_round_id];
                          const isUpstreamAnnounced = upRound?.status === 'announced' && upRound?.is_result_announced;
                          if (sub && sub.is_winner && isUpstreamAnnounced) {
                            win = sub.prize_amount || 0;
                          }
                        } else if (!t.is_linked && round.winning_numbers) {
                          const wn = round.winning_numbers;
                          const lt = round.lottery_type;
                          const w4set = wn['4_set'] || '';
                          const w3top = wn['3_top'] || (lt !== 'thai' && w4set.length >= 3 ? w4set.slice(1) : '') || '';
                          const w2top = wn['2_top'] || (lt !== 'thai' && w4set.length >= 2 ? w4set.slice(2) : '') || '';
                          const w2bottom = wn['2_bottom'] || (lt === 'lao' && w4set.length >= 2 ? w4set.slice(0, 2) : '') || '';
                          const w3topSorted = w3top.split('').sort().join('');
                          const floatCheck = (src: string, target: string) => {
                            let temp = target;
                            for (const ch of src) {
                              const idx = temp.indexOf(ch);
                              if (idx === -1) return false;
                              temp = temp.slice(0, idx) + temp.slice(idx + 1);
                            }
                            return true;
                          };

                          const num = t.numbers || '';
                          const bt = t.bet_type;
                          let isWinner = false;
                          let prize = 0;
                          let payoutRate = (betSettings?.payout !== undefined && betSettings?.payout !== null && !isNaN(Number(betSettings.payout)))
                            ? Number(betSettings.payout)
                            : (DEFAULT_PAYOUTS[bt] || 1);

                          if (bt === 'run_top' && w3top && num.length === 1) isWinner = w3top.includes(num);
                          else if (bt === 'run_bottom' && w2bottom && num.length === 1) isWinner = w2bottom.includes(num);
                          else if (bt === 'front_top_1' && w3top && w3top.length === 3 && num.length === 1) isWinner = num === w3top[0];
                          else if (bt === 'middle_top_1' && w3top && w3top.length === 3 && num.length === 1) isWinner = num === w3top[1];
                          else if (bt === 'back_top_1' && w3top && w3top.length === 3 && num.length === 1) isWinner = num === w3top[2];
                          else if (bt === 'front_bottom_1' && w2bottom && w2bottom.length === 2 && num.length === 1) isWinner = num === w2bottom[0];
                          else if (bt === 'back_bottom_1' && w2bottom && w2bottom.length === 2 && num.length === 1) isWinner = num === w2bottom[1];
                          else if (bt === 'pak_top' && w3top && w3top.length === 3 && num.length === 1) isWinner = w3top.includes(num);
                          else if (bt === 'pak_bottom' && w2bottom && w2bottom.length === 2 && num.length === 1) isWinner = w2bottom.includes(num);
                          else if (bt === '2_bottom' && w2bottom && num.length === 2) isWinner = num === w2bottom;
                          else if (bt === '2_top' && w2top && num.length === 2) isWinner = num === w2top;
                          else if ((bt === '3_top' || bt === '3_straight') && w3top && num.length === 3) isWinner = num === w3top;
                          else if ((bt === '3_tod' || bt === '3_tod_single') && w3top && num.length === 3) isWinner = num.split('').sort().join('') === w3topSorted;
                          else if (bt === '4_set' && w4set && num.length === 4) {
                            const r = calculate4SetPrizesDeno(num, w4set, betSettings?.prizes || DEFAULT_4_SET_SETTINGS.prizes);
                            if (r.totalPrize > 0) {
                              isWinner = true;
                              prize = r.totalPrize;
                            }
                          }

                          if (isWinner) {
                            win = bt === '4_set' ? prize : amt * payoutRate;
                          }
                        }
                      }
                      outgoingTotalWin += win;
                    });
                  }

                  // Append virtual round history item
                  combinedHistory.push({
                    id: round.id,
                    round_id: round.id,
                    total_entries: submissions?.length || 0,
                    total_amount: grandTotalBet,
                    total_commission: grandTotalCommission,
                    total_payout: grandTotalWin,
                    transferred_amount: outgoingTotalBet,
                    transferred_entries: (transfers || []).length,
                    upstream_commission: outgoingTotalCommission,
                    upstream_winnings: outgoingTotalWin,
                    round_date: round.round_date,
                    open_time: round.open_time,
                    close_time: round.close_time,
                    lottery_type: round.lottery_type,
                    lottery_name: round.lottery_name || round.lottery_type.toUpperCase(),
                  });
                }
              }

              // Filter combined history by closing time (close_time || open_time || round_date) matching Web App logic
              let historyList = combinedHistory;
              if (filterTime && (filterTime === 'm' || filterTime === 'w' || parseMonthYearParam(filterTime) !== null)) {
                let targetYear: number | null = null;
                let targetMonth: number | null = null;

                if (filterTime === 'm') {
                  const nowBangkok = new Date(Date.now() + 7 * 60 * 60 * 1000);
                  targetYear = nowBangkok.getUTCFullYear();
                  targetMonth = nowBangkok.getUTCMonth() + 1;
                } else if (filterTime !== 'w' && filterTime !== null) {
                  const parsed = parseMonthYearParam(filterTime);
                  if (parsed) {
                    targetYear = parsed.year;
                    targetMonth = parsed.month;
                  }
                }

                historyList = combinedHistory.filter((h: any) => {
                  const hDateStr = h.close_time || h.open_time || h.round_date;
                  if (!hDateStr) return true;

                  let yyyy: number;
                  let mm: number;
                  let ddStr: string;

                  if (/^\d{4}-\d{2}-\d{2}$/.test(String(hDateStr).trim())) {
                    const [y, m, d] = String(hDateStr).trim().split('-').map(Number);
                    yyyy = y;
                    mm = m;
                    ddStr = String(d).padStart(2, '0');
                  } else {
                    const d = new Date(hDateStr);
                    if (isNaN(d.getTime())) return true;
                    // If string contains timezone (e.g. +07:00 or Z), getUTC functions after parsing ISO string
                    // ISO strings with offset like +07:00 parsed by JS Date have correct UTC timestamp
                    // We extract local Bangkok year/month/date by shifting UTC by +7 hours:
                    const bkkDate = new Date(d.getTime() + 7 * 60 * 60 * 1000);
                    yyyy = bkkDate.getUTCFullYear();
                    mm = bkkDate.getUTCMonth() + 1;
                    ddStr = String(bkkDate.getUTCDate()).padStart(2, '0');
                  }

                  if (targetYear !== null && targetMonth !== null) {
                    return yyyy === targetYear && mm === targetMonth;
                  }
                  if (startDate && endDate) {
                    const mmStr = String(mm).padStart(2, '0');
                    const dateStr = `${yyyy}-${mmStr}-${ddStr}`;
                    return dateStr >= startDate! && dateStr <= endDate!;
                  }
                  return true;
                });
              }

              // Sort combined history by close_time / open_time / round_date descending
              historyList.sort((a: any, b: any) => new Date(b.close_time || b.open_time || b.round_date).getTime() - new Date(a.close_time || a.open_time || a.round_date).getTime());

              const uniqueTypes = Array.from(new Set(historyList.map((h: any) => h.lottery_type))).filter(Boolean);
              const typeMap: Record<string, string> = {
                'thai': 'ไทย',
                'lao': 'ลาว',
                'hanoi': 'ฮานอย',
                'stock': 'หุ้น',
                'yeekee': 'ยี่กี',
                'other': 'อื่นๆ'
              };
              const lotteryTypesText = filterLotteryType 
                ? (typeMap[filterLotteryType] || filterLotteryType)
                : uniqueTypes.map((t: any) => typeMap[t] || t).join(', ');

              if (historyList.length === 0) {
                await sendLineReply(replyToken, `📊 ไม่พบประวัติงวดหวยในช่วงเวลา "${rangeText}" ค่ะ`);
                continue;
              }

              let totalRounds = 0;
              let totalEntries = 0;
              let totalAmount = 0;
              let totalCommission = 0;
              let totalPayout = 0;

              let totalTransferredEntries = 0;
              let totalTransferred = 0;
              let totalUpstreamComm = 0;
              let totalUpstreamWin = 0;

              for (const h of historyList) {
                totalRounds++;
                totalEntries += (h.total_entries || 0);
                totalAmount += parseFloat(h.total_amount || 0);
                totalCommission += parseFloat(h.total_commission || 0);
                totalPayout += parseFloat(h.total_payout || 0);

                const hTransferred = parseFloat(h.transferred_amount || 0);
                const hUpstreamComm = parseFloat(h.upstream_commission || 0) > 0 
                  ? parseFloat(h.upstream_commission) 
                  : Math.round(hTransferred * (25 / 120));

                totalTransferredEntries += (h.transferred_entries || 0);
                totalTransferred += hTransferred;
                totalUpstreamComm += hUpstreamComm;
                totalUpstreamWin += parseFloat(h.upstream_winnings || 0);
              }

              const incomingProfit = totalAmount - totalCommission - totalPayout;
              const outgoingProfit = totalUpstreamWin + totalUpstreamComm - totalTransferred;
              const totalProfit = incomingProfit + outgoingProfit;
              const hasOutgoing = totalTransferred > 0;

              const bodyContents: Array<any> = [
                {
                  "type": "box",
                  "layout": "vertical",
                  "backgroundColor": "#f8f9fa",
                  "paddingAll": "md",
                  "cornerRadius": "md",
                  "contents": [
                    {
                      "type": "box",
                      "layout": "horizontal",
                      "contents": [
                        {
                          "type": "text",
                          "text": "🟢 ยอดรับ",
                          "weight": "bold",
                          "size": "sm",
                          "color": "#2e7d32"
                        },
                        {
                          "type": "text",
                          "text": `(${totalEntries.toLocaleString()} รายการ)`,
                          "size": "xs",
                          "color": "#757575",
                          "align": "end",
                          "gravity": "center"
                        }
                      ]
                    },
                    {
                      "type": "separator",
                      "margin": "sm",
                      "color": "#e2e8f0"
                    },
                    {
                      "type": "box",
                      "layout": "horizontal",
                      "margin": "sm",
                      "contents": [
                        { "type": "text", "text": "ยอดรวม", "size": "sm", "color": "#555555" },
                        { "type": "text", "text": `+฿${Math.round(totalAmount).toLocaleString('th-TH')}`, "size": "sm", "align": "end", "color": "#333333", "weight": "bold" }
                      ]
                    },
                    {
                      "type": "box",
                      "layout": "horizontal",
                      "margin": "xs",
                      "contents": [
                        { "type": "text", "text": "ค่าคอม", "size": "sm", "color": "#555555" },
                        { "type": "text", "text": `-฿${Math.round(totalCommission).toLocaleString('th-TH')}`, "size": "sm", "align": "end", "color": "#666666" }
                      ]
                    },
                    {
                      "type": "box",
                      "layout": "horizontal",
                      "margin": "xs",
                      "contents": [
                        { "type": "text", "text": "จ่าย", "size": "sm", "color": "#555555" },
                        { "type": "text", "text": `-฿${Math.round(totalPayout).toLocaleString('th-TH')}`, "size": "sm", "align": "end", "color": "#666666" }
                      ]
                    },
                    {
                      "type": "separator",
                      "margin": "sm",
                      "color": "#e2e8f0"
                    },
                    {
                      "type": "box",
                      "layout": "horizontal",
                      "margin": "sm",
                      "contents": [
                        { "type": "text", "text": "กำไรยอดรับ", "weight": "bold", "size": "sm", "color": "#333333" },
                        {
                          "type": "text",
                          "text": `${incomingProfit >= 0 ? '+' : '-'}฿${Math.abs(Math.round(incomingProfit)).toLocaleString('th-TH')}`,
                          "weight": "bold",
                          "size": "sm",
                          "align": "end",
                          "color": incomingProfit >= 0 ? "#2e7d32" : "#c62828"
                        }
                      ]
                    }
                  ]
                }
              ];

              if (hasOutgoing) {
                bodyContents.push({
                  "type": "box",
                  "layout": "vertical",
                  "backgroundColor": "#fdf8f7",
                  "paddingAll": "md",
                  "cornerRadius": "md",
                  "margin": "md",
                  "contents": [
                    {
                      "type": "box",
                      "layout": "horizontal",
                      "contents": [
                        {
                          "type": "text",
                          "text": "🔴 ยอดส่ง",
                          "weight": "bold",
                          "size": "sm",
                          "color": "#c62828"
                        },
                        {
                          "type": "text",
                          "text": `(${totalTransferredEntries.toLocaleString()} รายการ)`,
                          "size": "xs",
                          "color": "#757575",
                          "align": "end",
                          "gravity": "center"
                        }
                      ]
                    },
                    {
                      "type": "separator",
                      "margin": "sm",
                      "color": "#f1e3e1"
                    },
                    {
                      "type": "box",
                      "layout": "horizontal",
                      "margin": "sm",
                      "contents": [
                        { "type": "text", "text": "ยอดรวม", "size": "sm", "color": "#555555" },
                        { "type": "text", "text": `-฿${Math.round(totalTransferred).toLocaleString('th-TH')}`, "size": "sm", "align": "end", "color": "#333333", "weight": "bold" }
                      ]
                    },
                    {
                      "type": "box",
                      "layout": "horizontal",
                      "margin": "xs",
                      "contents": [
                        { "type": "text", "text": "ค่าคอม", "size": "sm", "color": "#555555" },
                        { "type": "text", "text": `+฿${Math.round(totalUpstreamComm).toLocaleString('th-TH')}`, "size": "sm", "align": "end", "color": "#666666" }
                      ]
                    },
                    {
                      "type": "box",
                      "layout": "horizontal",
                      "margin": "xs",
                      "contents": [
                        { "type": "text", "text": "รับ", "size": "sm", "color": "#555555" },
                        { "type": "text", "text": `฿${Math.round(totalUpstreamWin).toLocaleString('th-TH')}`, "size": "sm", "align": "end", "color": "#666666" }
                      ]
                    },
                    {
                      "type": "separator",
                      "margin": "sm",
                      "color": "#f1e3e1"
                    },
                    {
                      "type": "box",
                      "layout": "horizontal",
                      "margin": "sm",
                      "contents": [
                        { "type": "text", "text": "กำไรยอดส่ง", "weight": "bold", "size": "sm", "color": "#333333" },
                        {
                          "type": "text",
                          "text": `${outgoingProfit >= 0 ? '+' : '-'}฿${Math.abs(Math.round(outgoingProfit)).toLocaleString('th-TH')}`,
                          "weight": "bold",
                          "size": "sm",
                          "align": "end",
                          "color": outgoingProfit >= 0 ? "#2e7d32" : "#c62828"
                        }
                      ]
                    }
                  ]
                });
              }

              const altText = `📊 สรุปกำไร/ขาดทุน${lotteryTypesText ? ` (${lotteryTypesText})` : ''}\nช่วงเวลา: ${rangeText}\n(จำนวนงวด: ${totalRounds} งวด)\nกำไรรวม: ${totalProfit >= 0 ? '+' : '-'}฿${Math.abs(Math.round(totalProfit)).toLocaleString('th-TH')}`;

              const flexMessage = {
                "type": "flex",
                "altText": altText,
                "contents": {
                  "type": "bubble",
                  "size": "mega",
                  "header": {
                    "type": "box",
                    "layout": "vertical",
                    "backgroundColor": "#1F1A3A",
                    "paddingAll": "lg",
                    "contents": [
                      {
                        "type": "text",
                        "text": `📊 สรุปกำไร/ขาดทุน${lotteryTypesText ? ` (${lotteryTypesText})` : ''}`,
                        "weight": "bold",
                        "size": "lg",
                        "color": "#ffffff",
                        "wrap": true
                      },
                      {
                        "type": "text",
                        "text": `ช่วงเวลา: ${rangeText} (${totalRounds} งวด)`,
                        "size": "xs",
                        "color": "#b8b2e0",
                        "margin": "xs"
                      }
                    ]
                  },
                  "body": {
                    "type": "box",
                    "layout": "vertical",
                    "paddingAll": "md",
                    "spacing": "md",
                    "contents": bodyContents
                  },
                  "footer": {
                    "type": "box",
                    "layout": "vertical",
                    "contents": [
                      {
                        "type": "box",
                        "layout": "vertical",
                        "backgroundColor": totalProfit >= 0 ? "#e8f5e9" : "#ffebee",
                        "paddingAll": "md",
                        "cornerRadius": "md",
                        "contents": [
                          {
                            "type": "box",
                            "layout": "horizontal",
                            "contents": [
                              {
                                "type": "text",
                                "text": "💵 กำไรรวมสุทธิ",
                                "weight": "bold",
                                "size": "md",
                                "color": totalProfit >= 0 ? "#2e7d32" : "#c62828",
                                "gravity": "center"
                              },
                              {
                                "type": "text",
                                "text": `${totalProfit >= 0 ? '+' : '-'}฿${Math.abs(Math.round(totalProfit)).toLocaleString('th-TH')}`,
                                "weight": "bold",
                                "size": "lg",
                                "align": "end",
                                "color": totalProfit >= 0 ? "#1b5e20" : "#b71c1c"
                              }
                            ]
                          }
                        ]
                      }
                    ]
                  }
                }
              };

              await sendLineReply(replyToken, flexMessage);
              continue;
            }

            // ─── COMMAND: /สรุป หรือ /summary ───
            if (text.startsWith('/summary') || text.startsWith('/สรุป')) {
              if (!showOwnOnly && !permissions.can_view_total) {
                await sendLineReply(replyToken, `❌ คุณไม่มีสิทธิ์เข้าถึงรายงานสรุปงวด`);
                continue;
              }

              // --- PARSE PARAM: winning numbers (announce) OR a past round date OR a member OR member+date ---
              const isSummaryTh = text.startsWith('/สรุป');
              const prefixLen = isSummaryTh ? '/สรุป'.length : '/summary'.length;
              const rawParamFull = text.substring(prefixLen).trim();
              const { cleanedParam: rawParam, showDealerBank: showSummaryDealerBank } = extractBankFlagFromParam(rawParamFull);

              const parsed = parseMemberAndRoundDateParam(rawParam);
              const requestedRoundDate = parsed?.dateStr || null;
              const rawDateParam = parsed?.rawDate || '';
              const memberLookupParam = parsed?.memberParam || '';
              const requestedSessionNum = parsed?.sessionNumber || null;

              if (memberLookupParam !== '') {
                if (showOwnOnly || !permissions.can_view_total) {
                  await sendLineReply(replyToken, `❌ คุณไม่มีสิทธิ์ดูสรุปของสมาชิกคนอื่น\nพิมพ์ /สรุป เพื่อดูสรุปของตัวเอง`);
                  continue;
                }
              } else if (shouldBlockAdminCommandInMemberGroup({ text, normText, ctx: chatScopeCtx })) {
                await sendLineReply(replyToken, ADMIN_GROUP_ONLY_MESSAGE);
                continue;
              }

              const summaryLotteryType = groupLink ? (groupLink.lottery_type || 'thai') : (privateSession?.lottery_type || 'lao');

              let activeRound: any;
              let sameDaySummaryRounds: any[] = [];
              if (requestedRoundDate || requestedSessionNum) {
                const { data: recentRounds } = await supabase
                  .from('lottery_rounds')
                  .select('*')
                  .eq('dealer_id', dealerId)
                  .eq('lottery_type', summaryLotteryType)
                  .is('dealer_deleted_at', null)
                  .order('created_at', { ascending: false })
                  .limit(100);

                const targetDate = requestedRoundDate || getRoundBkkDateStr((recentRounds || [])[0]) || getRoundBkkDateStr({ close_time: new Date().toISOString() })!;
                sameDaySummaryRounds = findRoundsByDate(recentRounds || [], targetDate);
                const dateRound = findRoundByDate(recentRounds || [], targetDate, requestedSessionNum);

                if (!dateRound) {
                  const sessionHint = requestedSessionNum ? ` รอบที่ ${requestedSessionNum}` : '';
                  await sendLineReply(replyToken, `❌ ไม่พบงวดหวย ${summaryLotteryType.toUpperCase()} ของวันที่ ${rawDateParam || targetDate}${sessionHint}\n(งวดอาจถูกลบไปแล้ว หรือยังไม่ได้สร้างงวดของวันนั้น)`);
                  continue;
                }
                activeRound = dateRound;
              } else {
                const { data: recentRounds } = await supabase
                  .from('lottery_rounds')
                  .select('*')
                  .eq('dealer_id', dealerId)
                  .eq('lottery_type', summaryLotteryType)
                  .in('status', ['open', 'closed', 'announced'])
                  .is('dealer_deleted_at', null)
                  .order('created_at', { ascending: false })
                  .limit(20);

                const latestRound = (recentRounds || [])[0];
                if (!latestRound) {
                  await sendLineReply(replyToken, `❌ ไม่มีงวดที่กำลังเปิดรับแทงหรือกำลังตรวจผลสำหรับหวยประเภท ${summaryLotteryType.toUpperCase()}`);
                  continue;
                }
                activeRound = latestRound;
                const latestDate = getRoundBkkDateStr(latestRound);
                if (latestDate) {
                  sameDaySummaryRounds = findRoundsByDate(recentRounds || [], latestDate);
                }
              }

              // Check if the param is a valid winning number format (only when NOT a past round date)
              const isValidWinningNum = !requestedRoundDate && memberLookupParam !== "" && !!parseWinningNumbers(memberLookupParam, activeRound.lottery_type);

              if (shouldBlockAdminCommandInMemberGroup({
                text,
                normText,
                ctx: chatScopeCtx,
                isValidSummaryWinningNum: isValidWinningNum
              })) {
                await sendLineReply(replyToken, ADMIN_GROUP_ONLY_MESSAGE);
                continue;
              }

              let targetMember: any = null;
              if (memberLookupParam !== "" && !isValidWinningNum && !showOwnOnly) {
                // Look up member by name, member code, or user_id
                const { data: memberships } = await supabase
                  .from('user_dealer_memberships')
                  .select(`
                    user_id,
                    profiles:user_id (
                      id,
                      full_name,
                      line_user_id,
                      member_code
                    )
                  `)
                  .eq('dealer_id', dealerId)
                  .eq('status', 'active');

                if (memberships && memberships.length > 0) {
                  const searchNormalized = memberLookupParam.trim().toLowerCase();
                  const memberCodeOf = (m: any) => m.profiles?.member_code;

                  // 1. Exact full UUID
                  let matches = memberships.filter((m: any) =>
                    m.user_id === memberLookupParam || m.profiles?.id === memberLookupParam
                  );

                  // 2. Member code — e.g. /สรุป/10048 หรือ /สรุป 10048 หรือ /สรุป 10039/8-9-69
                  //    Resolves duplicate display names with an exact handle.
                  if (matches.length === 0 && isMemberCodeParam(memberLookupParam)) {
                    const codeMatches = matchMembersByCode(memberships, memberLookupParam, memberCodeOf);
                    if (codeMatches.length > 0) {
                      matches = codeMatches;
                    }
                  }

                  // 2.5 Direct code match even if fewer/more digits
                  if (matches.length === 0) {
                    const directCodeMatches = memberships.filter((m: any) => (memberCodeOf(m) || '').trim() === memberLookupParam.trim());
                    if (directCodeMatches.length > 0) {
                      matches = directCodeMatches;
                    }
                  }

                  // 3. Fallback to name search
                  if (matches.length === 0) {
                    matches = memberships.filter((m: any) =>
                      m.profiles?.full_name?.toLowerCase().includes(searchNormalized)
                    );
                  }

                  if (matches.length === 1) {
                    targetMember = matches[0];
                  } else if (matches.length > 1) {
                    const list = matches.map((m: any) =>
                      `- คุณ ${m.profiles?.full_name || 'ไม่ทราบชื่อ'} (รหัส: ${memberCodeOf(m) || '-'})`
                    ).join('\n');
                    const exampleCode = memberCodeOf(matches[0]);
                    const hint = exampleCode
                      ? `\nกรุณาใช้รหัสสมาชิกแทนชื่อ เช่น /สรุป/${exampleCode}`
                      : `\nกรุณาระบุชื่อที่เจาะจงขึ้น`;
                    await sendLineReply(replyToken, `⚠️ พบสมาชิกมากกว่า 1 คนที่สอดคล้องกับ "${memberLookupParam}":\n${list}${hint}`);
                    continue;
                  } else {
                    await sendLineReply(replyToken, `❌ ไม่พบสมาชิกที่มีชื่อหรือรหัสสอดคล้องกับ "${memberLookupParam}"\nดูรหัสสมาชิกได้ที่คำสั่ง /สมาชิก หรือ /คนส่ง`);
                    continue;
                  }
                } else {
                  await sendLineReply(replyToken, `❌ ไม่พบข้อมูลสมาชิกในระบบดีลเลอร์นี้`);
                  continue;
                }
              }

              if (targetMember) {
                showOwnOnly = true;
                targetUserId = targetMember.user_id;
                memberProfileName = targetMember.profiles?.full_name || 'Member';
              }

              // Winning-number announcement only when param is provided AND is NOT a date AND is a valid winning number
              if (memberLookupParam !== "" && !requestedRoundDate && isValidWinningNum) {
                // ต้องปิดรับก่อน หรือหมดเวลารับแทง (close_time) แล้ว ถึงจะประกาศผลได้
                if (isRoundOpenBeforeCloseTime(activeRound)) {
                  let closeHint = '';
                  if (activeRound.close_time) {
                    const ct = new Date(activeRound.close_time);
                    if (!isNaN(ct.getTime())) {
                      const ctStr = ct.toLocaleTimeString('th-TH', {
                        timeZone: 'Asia/Bangkok',
                        hour: '2-digit',
                        minute: '2-digit',
                        hour12: false
                      });
                      closeHint = ` (ปิดรับ ${ctStr} น.)`;
                    }
                  }
                  await sendLineReply(replyToken, `❌ ไม่สามารถประกาศผลได้ เพราะงวดนี้ยังเปิดรับแทงอยู่${closeHint}\nกรุณารอให้หมดเวลาส่ง หรือปิดรับก่อนโดยใช้คำสั่ง /ปิด`);
                  continue;
                }
                if (showOwnOnly) {
                  await sendLineReply(replyToken, `❌ คุณไม่มีสิทธิ์บันทึกผลรางวัล`);
                  continue;
                }

                const parsedWinning = parseWinningNumbers(memberLookupParam, activeRound.lottery_type);
                if (!parsedWinning) {
                  await sendLineReply(replyToken, `❌ รูปแบบเลขรางวัลไม่ถูกต้อง\n${getWinningNumberFormatHelp(activeRound.lottery_type)}`);
                  continue;
                }

                const isEditing = activeRound.is_result_announced === true;

                // Update lottery round with winning numbers (and ensure round/temp access are closed)
                const { error: updateRoundErr } = await supabase
                  .from('lottery_rounds')
                  .update({
                    winning_numbers: parsedWinning,
                    is_result_announced: true,
                    status: 'announced',
                    temp_open_member_id: null,
                    temp_open_expires_at: null,
                    temp_open_members: {},
                    updated_at: new Date().toISOString()
                  })
                  .eq('id', activeRound.id);

                if (updateRoundErr) {
                  console.error('updateRound ERROR:', JSON.stringify(updateRoundErr));
                  await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาดในการบันทึกผลรางวัล: ${updateRoundErr.message}`);
                  continue;
                }

                // Calculate winners atomically (calculate_round_winners resets & recalculates inside one transaction)
                const { error: rpcErr } = await supabase
                  .rpc('calculate_round_winners', { p_round_id: activeRound.id });

                if (rpcErr) {
                  console.error('Error running calculate_round_winners:', JSON.stringify(rpcErr));
                }

                // Deduct billing based on subscription package
                try {
                  const { data: dealerSubs } = await supabase
                    .from('dealer_subscriptions')
                    .select('billing_model, subscription_packages(billing_model, profit_percentage_rate)')
                    .eq('dealer_id', activeRound.dealer_id)
                    .in('status', ['active', 'trial'])
                    .order('created_at', { ascending: false })
                    .limit(1);
                  
                  const dealerSub = dealerSubs?.[0];
                  const billingModel = dealerSub?.subscription_packages?.billing_model || dealerSub?.billing_model;

                  if (billingModel === 'profit_percentage') {
                    if (!isEditing) {
                      const previousPending = activeRound.charged_credit_amount || 0;
                      await deductProfitBasedCreditDeno(activeRound.dealer_id, activeRound.id, previousPending);
                    }
                  } else {
                    const previouslyCharged = activeRound.charged_credit_amount || 0;
                    await deductAdditionalCreditForRoundDeno(activeRound.dealer_id, activeRound.id, previouslyCharged);
                  }
                } catch (billingErr) {
                  console.error('Billing deduction calculation failed:', billingErr);
                }

                // Update local activeRound properties
                activeRound.winning_numbers = parsedWinning;
                activeRound.is_result_announced = true;
                activeRound.status = 'announced';
              }

              // Treat is_result_announced (+ winning_numbers) as the source of truth,
              // matching the web app. status may drift (e.g. closed/re-opened) but
              // results should still display once announced.
              const isAnnounced = activeRound.is_result_announced === true && !!activeRound.winning_numbers;

              // Generate the summary Flex Message and ALT text using the helper function
              const { flexMessage } = await generateRoundSummaryFlex(
                activeRound,
                showOwnOnly,
                showOwnOnly && targetUserId ? targetUserId : null,
                memberProfileName,
                profile,
                {
                  hideCommission: hideCommissionForSender,
                  submittedByLineUserId: assistantLineUidFilter,
                  assistantDisplayName: assistantDisplayNameForSummary,
                  forceShowDealerBank: showSummaryDealerBank,
                }
              );

              const summaryQuickBase = [
                isSummaryTh ? '/สรุป' : '/summary',
                memberLookupParam || '',
                rawDateParam || ''
              ].filter(Boolean).join(' ');
              const summaryQuickReply = buildSessionQuickReply(summaryQuickBase, sameDaySummaryRounds, activeRound.id);
              await sendLineReply(replyToken, attachQuickReply(flexMessage, summaryQuickReply), groupId || userId);
              continue;
            }

            // ─── COMMAND: /ยอดรวม, /total หรือ /ยอด ───
            const totalCmd = parseTotalShortcutCommand(text);
            if (totalCmd.matched) {
              const { cleanedParam: rawSearchArg, showDealerBank: showTotalDealerBank } = extractBankFlagFromParam(totalCmd.rawArg);

              const parsed = parseMemberAndRoundDateParam(rawSearchArg);
              const requestedRoundDate = parsed?.dateStr || null;
              const rawDateParam = parsed?.rawDate || '';
              const searchArg = parsed?.memberParam || '';
              const requestedTotalSession = parsed?.sessionNumber || null;

              if (searchArg !== '') {
                if (showOwnOnly || !permissions.can_view_total) {
                  await sendLineReply(replyToken, `❌ คุณไม่มีสิทธิ์เข้าถึงรายงานยอดรวมของสมาชิกรายอื่น`);
                  continue;
                }
              } else {
                if (!showOwnOnly && !permissions.can_view_total) {
                  await sendLineReply(replyToken, `❌ คุณไม่มีสิทธิ์เข้าถึงรายงานยอดรวม`);
                  continue;
                }
              }

              const targetLotteryType = groupLink ? (groupLink.lottery_type || 'thai') : (privateSession?.lottery_type || 'lao');

              let activeRound: any = null;
              if (requestedRoundDate || requestedTotalSession) {
                const { data: recentRounds } = await supabase
                  .from('lottery_rounds')
                  .select('id, round_date, open_time, close_time, session_number, status, is_result_announced, winning_numbers, lottery_type, lottery_name, dealer_id, set_prices')
                  .eq('dealer_id', dealerId)
                  .eq('lottery_type', targetLotteryType)
                  .is('dealer_deleted_at', null)
                  .is('audit_locked_at', null)
                  .order('created_at', { ascending: false })
                  .limit(100);

                const targetDate = requestedRoundDate || getRoundBkkDateStr((recentRounds || [])[0]) || getRoundBkkDateStr({ close_time: new Date().toISOString() })!;
                const dateRound = findRoundByDate(recentRounds || [], targetDate, requestedTotalSession);
                if (!dateRound) {
                  const sessionHint = requestedTotalSession ? ` รอบที่ ${requestedTotalSession}` : '';
                  await sendLineReply(replyToken, `❌ ไม่พบงวดหวย ${targetLotteryType.toUpperCase()} ของวันที่ ${rawDateParam || targetDate}${sessionHint}\n(งวดอาจถูกลบไปแล้ว หรือยังไม่ได้สร้างงวดของวันนั้น)`);
                  continue;
                }
                activeRound = dateRound;
              } else {
                const { data: latestRound } = await supabase
                  .from('lottery_rounds')
                  .select('id, round_date, close_time, status, is_result_announced, winning_numbers, lottery_type, lottery_name, dealer_id, set_prices')
                  .eq('dealer_id', dealerId)
                  .eq('lottery_type', targetLotteryType)
                  .in('status', ['open', 'closed', 'announced'])
                  .is('dealer_deleted_at', null)
        .is('audit_locked_at', null)
                  .order('created_at', { ascending: false })
                  .limit(1)
                  .maybeSingle();

                if (!latestRound) {
                  await sendLineReply(replyToken, `❌ ไม่มีงวดที่กำลังเปิดรับแทงสำหรับหวยประเภท ${targetLotteryType.toUpperCase()}`);
                  continue;
                }
                activeRound = latestRound;
              }

              let matchedUserId: string | null = null;
              let matchedUserName = '';

              if (searchArg !== '') {
                // 1. Fetch dealer's active memberships
                const { data: memberships, error: memErr } = await supabase
                  .from('user_dealer_memberships')
                  .select(`
                    user_id,
                    profiles:user_id (
                      id,
                      full_name,
                      line_poy_display,
                      line_user_id,
                      email,
                      member_code
                    )
                  `)
                  .eq('dealer_id', dealerId)
                  .eq('status', 'active');

                if (memErr) {
                  await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาดในการดึงข้อมูลสมาชิก`);
                  continue;
                }

                // 2. Fetch group members for this LINE group
                let groupMembers: any[] = [];
                if (groupLink?.line_group_id) {
                  const { data: gmData } = await supabase
                    .from('line_group_members')
                    .select('user_id, line_user_id, display_name')
                    .eq('line_group_id', groupLink.line_group_id);
                  groupMembers = gmData || [];
                }

                const cleanArg = searchArg.toLowerCase().trim();

                // Find matches from memberships
                const candidates: Array<{
                  user_id: string;
                  full_name: string;
                  line_user_id: string;
                  email: string;
                  group_display_name: string;
                  member_code: string;
                }> = [];

                (memberships || []).forEach((m: any) => {
                  const p = m.profiles;
                  if (p) {
                    const gm = (groupMembers || []).find((g: any) => g.user_id === p.id || (g.line_user_id === p.line_user_id && p.line_user_id));
                    candidates.push({
                      user_id: p.id,
                      full_name: p.full_name || '',
                      line_user_id: p.line_user_id || '',
                      email: p.email || '',
                      group_display_name: gm?.display_name || '',
                      member_code: (p.member_code || '').trim()
                    });
                  }
                });

                // Let's perform matches
                // 1. Exact match on UUID
                let matches = candidates.filter(c => c.user_id.toLowerCase() === cleanArg);

                // 2. Exact match on member_code (e.g. 10039)
                if (matches.length === 0) {
                  matches = candidates.filter(c => c.member_code && c.member_code.toLowerCase() === cleanArg);
                }

                // 3. Exact match on line_user_id
                if (matches.length === 0) {
                  matches = candidates.filter(c => c.line_user_id.toLowerCase() === cleanArg);
                }

                // 4. Exact match on full_name or group_display_name
                if (matches.length === 0) {
                  matches = candidates.filter(c => 
                    c.full_name.toLowerCase() === cleanArg ||
                    c.group_display_name.toLowerCase() === cleanArg
                  );
                }

                // 5. Substring match on full_name, group_display_name, email
                if (matches.length === 0) {
                  matches = candidates.filter(c => 
                    c.full_name.toLowerCase().includes(cleanArg) ||
                    c.group_display_name.toLowerCase().includes(cleanArg) ||
                    c.email.toLowerCase().includes(cleanArg)
                  );
                }

                if (matches.length === 0) {
                  await sendLineReply(replyToken, `❌ ไม่พบสมาชิกที่ตรงกับ "${searchArg}"`);
                  continue;
                }

                if (matches.length > 1) {
                  const names = matches.map(c => `คุณ ${c.full_name || c.group_display_name || 'ไม่ทราบชื่อ'}${c.member_code ? ` (รหัส: ${c.member_code})` : ''}`).join(', ');
                  await sendLineReply(replyToken, `⚠️ พบสมาชิกมากกว่า 1 คนที่ตรงกับ "${searchArg}":\n${names}\nกรุณาระบุรหัสสมาชิกหรือชื่อที่ละเอียดขึ้นค่ะ`);
                  continue;
                }

                const matchedCandidate = matches[0];
                matchedUserId = matchedCandidate.user_id;
                matchedUserName = matchedCandidate.full_name || matchedCandidate.group_display_name || 'ไม่ทราบชื่อ';
              }

              let targetIdForSubmissions: string | null = null;
              if (matchedUserId) {
                targetIdForSubmissions = matchedUserId;
              } else if (showOwnOnly && targetUserId) {
                targetIdForSubmissions = targetUserId;
              }

              let submissions = [];
              let sumErr = null;
              try {
                submissions = await fetchAllSubmissions(
                  activeRound.id,
                  targetIdForSubmissions,
                  showOwnOnly ? assistantLineUidFilter : null
                );
              } catch (err) {
                sumErr = err;
              }

              if (sumErr) {
                await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาดในการคำนวณยอดรวม`);
                continue;
              }

              // Fetch user_settings for dynamic commission calculation
              const subUserIds = [...new Set((submissions || []).map((s: any) => s.user_id).filter(Boolean))];
              const userSettingsMap: Record<string, any> = {};
              if (subUserIds.length > 0) {
                const roundDealerId = activeRound.dealer_id || dealerId;
                let settingsQuery = supabase
                  .from('user_settings')
                  .select('*')
                  .in('user_id', subUserIds);
                if (roundDealerId) {
                  settingsQuery = settingsQuery.eq('dealer_id', roundDealerId);
                }
                const { data: settingsData } = await settingsQuery;
                (settingsData || []).forEach((s: any) => {
                  userSettingsMap[s.user_id] = s;
                });
              }

              let roundWinningNumbers = activeRound?.winning_numbers;
              if (typeof roundWinningNumbers === 'string') {
                try {
                  roundWinningNumbers = JSON.parse(roundWinningNumbers);
                } catch (_) {}
              }
              const isAnnounced = (activeRound?.status === 'announced' || activeRound?.is_result_announced === true) && !!roundWinningNumbers && Object.keys(roundWinningNumbers).length > 0;
              const setPrice = activeRound?.set_prices?.['4_top'] || 120;
              const isSingleMember = !!matchedUserId || showOwnOnly;
              const roundNumberLimits = isAnnounced ? await fetchActiveNumberLimits(activeRound.id) : [];

              interface BetTypeSummary {
                amount: number;
                commission: number;
                rates: Set<number>;
                isFixed: boolean;
                isSet: boolean;
                winBetAmount: number;
                winPrizeAmount: number;
                totalSets: number;
                winSets: number;
              }

              const betTypeSummaries: Record<string, BetTypeSummary> = {};
              let grandTotal = 0;
              let totalCommission = 0;
              let totalWin = 0;

              (submissions || []).forEach((s: any) => {
                const amt = Number(s.amount || 0);
                const uSetting = userSettingsMap[s.user_id];
                const commInfo = calculateSubmissionCommission(s, targetLotteryType, uSetting, activeRound);
                const comm = (s.commission_amount != null && !isNaN(Number(s.commission_amount)))
                  ? Number(s.commission_amount)
                  : commInfo.commission;

                let win = 0;
                let isWin = false;

                if (isAnnounced) {
                  if (s.is_winner) {
                    if (s.bet_type === '4_set' || s.bet_type === '4_top') {
                      win = s.prize_amount != null ? Number(s.prize_amount) : 0;
                    } else {
                      win = s.prize_amount != null ? Number(s.prize_amount) : 0;
                    }
                  }
                  if (win === 0 && roundWinningNumbers) {
                    const winResult = checkTransferWin(
                      s.bet_type,
                      s.numbers,
                      roundWinningNumbers,
                      activeRound.lottery_type,
                      amt,
                      setPrice,
                      DEFAULT_4_SET_SETTINGS.prizes
                    );
                    if (winResult.wins) {
                      win = calculateFallbackSubmissionWin({
                        sub: s,
                        basePayout: winResult.payout,
                        numberLimits: roundNumberLimits
                      });
                    }
                  }
                  if (win > 0 || s.is_winner) {
                    isWin = true;
                  }
                }

                if (!betTypeSummaries[s.bet_type]) {
                  betTypeSummaries[s.bet_type] = {
                    amount: 0,
                    commission: 0,
                    rates: new Set<number>(),
                    isFixed: commInfo.isFixed,
                    isSet: commInfo.isSet,
                    winBetAmount: 0,
                    winPrizeAmount: 0,
                    totalSets: 0,
                    winSets: 0
                  };
                }

                const numSets = s.bet_type === '4_set' ? Math.max(1, Math.floor(amt / setPrice)) : 0;
                betTypeSummaries[s.bet_type].amount += amt;
                betTypeSummaries[s.bet_type].commission += comm;
                if (s.bet_type === '4_set') {
                  betTypeSummaries[s.bet_type].totalSets += numSets;
                }
                if (commInfo.rate !== undefined) {
                  betTypeSummaries[s.bet_type].rates.add(commInfo.rate);
                }

                if (isWin) {
                  betTypeSummaries[s.bet_type].winBetAmount += amt;
                  betTypeSummaries[s.bet_type].winPrizeAmount += win;
                  if (s.bet_type === '4_set') {
                    betTypeSummaries[s.bet_type].winSets += numSets;
                  }
                  totalWin += win;
                }

                grandTotal += amt;
                totalCommission += comm;
              });

              // Strict sort order based on Image 2:
              // 1. ลอยบน, 2. ลอยล่าง, 3. ปักบน, 4. ปักล่าง, 5. 2 ตัวบน, 6. 2 ตัวหน้า, 7. 2 ตัวถ่าง,
              // 8. 2 ตัวลอย, 9. 2 ตัวล่าง, 10. 3 ตัวบน, 11. 3 ตัวโต๊ด, 12. 3 ตัวล่าง, 13. 4 ตัวลอย, 14. 5 ตัวลอย
              const BET_TYPE_ORDER: Record<string, number> = {
                'run_top': 10,
                'run_bottom': 20,
                'pak_top': 30,
                'front_top_1': 31,
                'middle_top_1': 32,
                'back_top_1': 33,
                'pak_bottom': 40,
                'front_bottom_1': 41,
                'back_bottom_1': 42,
                '2_top': 50,
                '2_back': 51,
                '2_front': 60,
                '2_front_single': 61,
                '2_center': 70,
                '2_spread': 71,
                '2_tang': 72,
                '2_run': 80,
                '2_teng': 81,
                '2_have': 82,
                '2_bottom': 90,
                '3_top': 100,
                '3_straight': 101,
                '6_top': 102,
                '3_tod': 110,
                '3_tod_single': 111,
                '3_bottom': 120,
                '3_front': 121,
                '3_back': 122,
                '4_float': 130,
                '5_float': 140,
                '4_set': 150,
                '4_top': 151,
                '4_tod': 152
              };

              const sortedBetEntries = Object.entries(betTypeSummaries).sort(([typeA], [typeB]) => {
                const orderA = BET_TYPE_ORDER[typeA] ?? 999;
                const orderB = BET_TYPE_ORDER[typeB] ?? 999;
                return orderA - orderB;
              });

              const LABELS: Record<string, string> = {
                'run_top': 'ลอยบน',
                'run_bottom': 'ลอยล่าง',
                'pak_top': 'ปักบน',
                'front_top_1': 'ปักบน',
                'middle_top_1': 'ปักบน',
                'back_top_1': 'ปักบน',
                'pak_bottom': 'ปักล่าง',
                'front_bottom_1': 'ปักล่าง',
                'back_bottom_1': 'ปักล่าง',
                '2_top': '2 ตัวบน',
                '2_back': '2 ตัวบน',
                '2_front': '2 ตัวหน้า',
                '2_front_single': '2 ตัวหน้า',
                '2_center': '2 ตัวถ่าง',
                '2_spread': '2 ตัวถ่าง',
                '2_tang': '2 ตัวถ่าง',
                '2_run': '2 ตัวลอย',
                '2_teng': '2 ตัวลอย',
                '2_have': '2 ตัวลอย',
                '2_bottom': '2 ตัวล่าง',
                '3_top': targetLotteryType === 'lao' || targetLotteryType === 'hanoi' ? '3 ตัวตรง' : '3 ตัวบน',
                '3_straight': targetLotteryType === 'lao' || targetLotteryType === 'hanoi' ? '3 ตัวตรง' : '3 ตัวบน',
                '6_top': '6 ตัวบน',
                '3_tod': '3 ตัวโต๊ด',
                '3_tod_single': '3 ตัวโต๊ด',
                '3_bottom': '3 ตัวล่าง',
                '3_front': '3 ตัวหน้า',
                '3_back': '3 ตัวหลัง',
                '4_float': '4 ตัวลอย',
                '5_float': '5 ตัวลอย',
                '4_set': '4 ตัวชุด', '4_a1': '4 ตัว A1', '4_b1': '4 ตัว B1', '4_c1': '4 ตัว C1', '4_small': '4 ตัวเล็ก (ล)', '4_big': '4 ตัวใหญ่ (ญ)',
                '4_top': '4 ตัวบน',
                '4_tod': '4 ตัวโต๊ด'
              };

              let summaryText = '';
              let headerTitle = '';
              const headerContents: any[] = [];
              const lotteryTypeName = activeRound?.lottery_name || LOTTERY_TYPE_NAMES[targetLotteryType] || (LOTTERY_TYPE_NAMES[activeRound?.lottery_type] || targetLotteryType.toUpperCase());

              if (matchedUserId) {
                headerTitle = `📈 ยอดรวมส่งโพย`;
                summaryText = `${headerTitle}\n`;
                summaryText += `งวดวันที่: ${getRoundDisplayDate(activeRound, false)} (${lotteryTypeName})\n`;
                summaryText += `ผู้ส่ง: คุณ ${matchedUserName}\n`;

                headerContents.push(
                  {
                    "type": "text",
                    "text": headerTitle,
                    "weight": "bold",
                    "size": "md",
                    "color": "#ffffff"
                  },
                  {
                    "type": "text",
                    "text": `งวดวันที่: ${getRoundDisplayDate(activeRound, false)} (${lotteryTypeName})`,
                    "size": "xs",
                    "color": "#e1d9f0",
                    "margin": "xs"
                  },
                  {
                    "type": "text",
                    "text": `ผู้ส่ง: คุณ ${matchedUserName}`,
                    "size": "xs",
                    "color": "#e1d9f0",
                    "margin": "xs"
                  }
                );
              } else if (showOwnOnly) {
                headerTitle = `📈 ยอดรวมส่งโพย`;
                summaryText = `${headerTitle}\n`;
                summaryText += `งวดวันที่: ${getRoundDisplayDate(activeRound, false)} (${lotteryTypeName})\n`;
                summaryText += `ผู้ส่ง: คุณ ${memberProfileName}\n`;

                headerContents.push(
                  {
                    "type": "text",
                    "text": headerTitle,
                    "weight": "bold",
                    "size": "md",
                    "color": "#ffffff"
                  },
                  {
                    "type": "text",
                    "text": `งวดวันที่: ${getRoundDisplayDate(activeRound, false)} (${lotteryTypeName})`,
                    "size": "xs",
                    "color": "#e1d9f0",
                    "margin": "xs"
                  },
                  {
                    "type": "text",
                    "text": `ผู้ส่ง: คุณ ${memberProfileName}`,
                    "size": "xs",
                    "color": "#e1d9f0",
                    "margin": "xs"
                  }
                );
              } else {
                headerTitle = `📈 ยอดรวมส่งโพย`;
                summaryText = `${headerTitle}\n`;
                summaryText += `งวดวันที่: ${getRoundDisplayDate(activeRound, false)} (${lotteryTypeName})\n`;

                headerContents.push(
                  {
                    "type": "text",
                    "text": headerTitle,
                    "weight": "bold",
                    "size": "md",
                    "color": "#ffffff"
                  },
                  {
                    "type": "text",
                    "text": `งวดวันที่: ${getRoundDisplayDate(activeRound, false)} (${lotteryTypeName})`,
                    "size": "xs",
                    "color": "#e1d9f0",
                    "margin": "xs"
                  }
                );
              }
              summaryText += `--------------------------\n`;

              const bubbleBodyContents: any[] = [];

              if (sortedBetEntries.length === 0) {
                const noBetsMsg = matchedUserId
                  ? `คุณ ${matchedUserName} ยังไม่มียอดแทงส่งเข้ามาในงวดนี้ค่ะ`
                  : (showOwnOnly ? `คุณยังไม่มียอดแทงส่งเข้ามาในงวดนี้ค่ะ` : `ยังไม่มียอดแทงส่งเข้ามาค่ะ`);
                summaryText += `${noBetsMsg}\n`;
                bubbleBodyContents.push({
                  "type": "text",
                  "text": noBetsMsg,
                  "size": "sm",
                  "color": "#888888",
                  "align": "center",
                  "margin": "md"
                });
              } else {
                for (const [type, summary] of sortedBetEntries) {
                  const roundedSum = Math.round(summary.amount);
                  const roundedWinBet = Math.round(summary.winBetAmount);
                  const roundedWinPrize = Math.round(summary.winPrizeAmount);

                  let rateLabel = '';
                  if (isSingleMember) {
                    if (summary.isSet) {
                      if (summary.rates.size === 1) {
                        const r = Array.from(summary.rates)[0];
                        rateLabel = `${r}บ./ชุด`;
                      }
                    } else if (summary.isFixed) {
                      if (summary.rates.size === 1) {
                        const r = Array.from(summary.rates)[0];
                        rateLabel = `฿${r}`;
                      }
                    } else {
                      if (summary.rates.size === 1) {
                        const r = Array.from(summary.rates)[0];
                        rateLabel = `${r}%`;
                      }
                    }
                  }

                  const commFormatted = summary.commission % 1 !== 0
                    ? summary.commission.toLocaleString('th-TH', { minimumFractionDigits: 1, maximumFractionDigits: 2 })
                    : summary.commission.toLocaleString('th-TH');

                  // Format: คอม 30% : 6720.0 (แสดง % เฉพาะสมาชิกรายคน ที่ admin ใช้คำสั่งไม่ต้องแสดง; ซ่อนเมื่อเป็นผู้ช่วยคีย์)
                  let commText = '';
                  if (!hideCommissionForSender) {
                    if (isSingleMember && rateLabel) {
                      commText = `คอม ${rateLabel} : ฿${commFormatted}`;
                    } else if (isSingleMember) {
                      commText = `คอม : ฿${commFormatted}`;
                    } else {
                      commText = `ค่าคอม: ฿${commFormatted}`;
                    }
                  }

                  const typeName = LABELS[type] || type;

                  if (isAnnounced) {
                    const betText = type === '4_set'
                      ? `แทง ${summary.totalSets.toLocaleString('th-TH')} ชุด/฿${roundedSum.toLocaleString('th-TH')}`
                      : `แทง ฿${roundedSum.toLocaleString('th-TH')}`;

                    const winText = type === '4_set'
                      ? `ถูก ${summary.winSets.toLocaleString('th-TH')} ชุด/฿${roundedWinPrize.toLocaleString('th-TH')}`
                      : `ถูก ฿${roundedWinBet.toLocaleString('th-TH')}/฿${roundedWinPrize.toLocaleString('th-TH')}`;

                    summaryText += hideCommissionForSender
                      ? `${typeName}: ${betText} ${winText}\n`
                      : `${typeName}: ${betText} (${commText}) ${winText}\n`;

                    const row2Contents: any[] = [];
                    if (!hideCommissionForSender) {
                      row2Contents.push({
                        "type": "text",
                        "text": commText,
                        "size": "xs",
                        "color": "#666666",
                        "flex": 5
                      });
                    }
                    row2Contents.push({
                      "type": "text",
                      "text": winText,
                      "size": "xs",
                      "align": "end",
                      "weight": "regular",
                      "color": roundedWinPrize > 0 ? "#ef4444" : "#888888",
                      "flex": hideCommissionForSender ? 12 : 7
                    });

                    bubbleBodyContents.push({
                      "type": "box",
                      "layout": "vertical",
                      "margin": "md",
                      "contents": [
                        {
                          "type": "box",
                          "layout": "horizontal",
                          "contents": [
                            {
                              "type": "text",
                              "text": typeName,
                              "size": "sm",
                              "color": "#333333",
                              "weight": "bold",
                              "flex": 5
                            },
                            {
                              "type": "text",
                              "text": betText,
                              "size": "sm",
                              "weight": "bold",
                              "align": "end",
                              "color": "#333333",
                              "flex": 7
                            }
                          ]
                        },
                        {
                          "type": "box",
                          "layout": "horizontal",
                          "margin": "xs",
                          "contents": row2Contents
                        }
                      ]
                    });
                  } else {
                    const unannouncedBetText = type === '4_set'
                      ? `${summary.totalSets.toLocaleString('th-TH')} ชุด/฿${roundedSum.toLocaleString('th-TH')}`
                      : `฿${roundedSum.toLocaleString('th-TH')}`;

                    summaryText += hideCommissionForSender
                      ? `${typeName}: ${unannouncedBetText}\n`
                      : `${typeName}: ${unannouncedBetText} (${commText})\n`;

                    const unannouncedBoxContents: any[] = [
                      {
                        "type": "box",
                        "layout": "horizontal",
                        "contents": [
                          {
                            "type": "text",
                            "text": typeName,
                            "size": "sm",
                            "color": "#333333",
                            "weight": "bold",
                            "flex": 5
                          },
                          {
                            "type": "text",
                            "text": unannouncedBetText,
                            "size": "sm",
                            "weight": "bold",
                            "align": "end",
                            "color": "#333333",
                            "flex": 7
                          }
                        ]
                      }
                    ];
                    if (!hideCommissionForSender) {
                      unannouncedBoxContents.push({
                        "type": "box",
                        "layout": "horizontal",
                        "margin": "xs",
                        "contents": [
                          {
                            "type": "text",
                            "text": commText,
                            "size": "xs",
                            "color": "#666666"
                          }
                        ]
                      });
                    }

                    bubbleBodyContents.push({
                      "type": "box",
                      "layout": "vertical",
                      "margin": "md",
                      "contents": unannouncedBoxContents
                    });
                  }
                }
              }

              const roundedGrandTotal = Math.round(grandTotal);
              const roundedTotalCommission = Math.round(totalCommission);
              const roundedLeftAmount = roundedGrandTotal - roundedTotalCommission;
              const roundedTotalWin = Math.round(totalWin);

              let outgoingProfit = 0;
              if (!isSingleMember) {
                const roundDealerId = activeRound.dealer_id || dealerId;
                const outRes = await calculateRoundOutgoingProfit(activeRound, roundDealerId, isAnnounced);
                outgoingProfit = outRes.outgoingProfit;
              }
              const roundedOutgoingProfit = Math.round(outgoingProfit);
              const outgoingSign = roundedOutgoingProfit > 0 ? '+' : (roundedOutgoingProfit < 0 ? '-' : '');
              const outgoingFormatted = roundedOutgoingProfit === 0
                ? '฿0'
                : `${outgoingSign}฿${Math.abs(roundedOutgoingProfit).toLocaleString('th-TH')}`;
              const outgoingColor = roundedOutgoingProfit > 0 ? '#10b981' : (roundedOutgoingProfit < 0 ? '#ef4444' : '#333333');

              // Perspective:
              // If showOwnOnly is true (member is querying their own summary):
              // Member Net = Winnings - Cost = roundedTotalWin - roundedLeftAmount
              // (If member won less than cost -> negative loss, RED #ef4444. If won more -> positive profit, GREEN #10b981)
              // If Admin is querying a single member:
              // Dealer Net = Cost - Winnings = roundedLeftAmount - roundedTotalWin
              // (If dealer collected more than payout -> positive profit, GREEN #10b981. If payout > cost -> negative loss, RED #ef4444)
              // If Admin is querying whole round (!isSingleMember):
              // Net Profit = (Cost - Winnings) + Outgoing Profit
              const isMemberView = showOwnOnly;
              let netProfit = 0;
              if (isMemberView) {
                netProfit = hideCommissionForSender
                  ? (roundedTotalWin - roundedGrandTotal)
                  : (roundedTotalWin - roundedLeftAmount);
              } else if (isSingleMember) {
                netProfit = roundedLeftAmount - roundedTotalWin;
              } else {
                const dealerProfit = grandTotal - totalWin - totalCommission;
                netProfit = Math.round(dealerProfit + outgoingProfit);
              }
              const netSign = netProfit > 0 ? '+' : (netProfit < 0 ? '-' : '');
              const netFormatted = netProfit === 0 ? '฿0' : `${netSign}฿${Math.abs(netProfit).toLocaleString('th-TH')}`;
              const netColor = netProfit >= 0 ? '#10b981' : '#ef4444';

              let footerBoxContents: any[] = [];

              if (isAnnounced) {
                const memberNetForBank = roundedTotalWin - roundedLeftAmount;
                const totalTransferBankInfo = (isSingleMember && !hideCommissionForSender && targetIdForSubmissions && memberNetForBank !== 0)
                  ? await fetchTransferBankAccount(supabase, {
                      dealerId: activeRound.dealer_id || dealerId,
                      memberUserId: targetIdForSubmissions,
                      memberNet: memberNetForBank
                    })
                  : null;
                const totalTransferBankText = formatTransferBankText(totalTransferBankInfo);

                summaryText += `--------------------------\n`;
                summaryText += `💰 ยอดรวมทั้งหมด: ฿${roundedGrandTotal.toLocaleString('th-TH')}\n`;
                if (!hideCommissionForSender) {
                  summaryText += `💸 ค่าคอม: ฿${roundedTotalCommission.toLocaleString('th-TH')}\n`;
                  summaryText += `💵 ยอดคงเหลือ: ฿${roundedLeftAmount.toLocaleString('th-TH')}\n`;
                }
                summaryText += `🏆 ยอดถูกทั้งหมด: ฿${roundedTotalWin.toLocaleString('th-TH')}\n`;
                if (!isSingleMember) {
                  summaryText += `📤 ยอดตีออกสุทธิ: ${outgoingFormatted}\n`;
                }
                summaryText += `⚖️ กำไรสุทธิ: ${netFormatted}`;
                if (totalTransferBankText) {
                  summaryText += `\n${totalTransferBankText}`;
                }

                footerBoxContents = [
                  {
                    "type": "box",
                    "layout": "horizontal",
                    "contents": [
                      {
                        "type": "text",
                        "text": "💰 ยอดรวมทั้งหมด:",
                        "size": "sm",
                        "color": "#555555"
                      },
                      {
                        "type": "text",
                        "text": `฿${roundedGrandTotal.toLocaleString('th-TH')}`,
                        "size": "sm",
                        "weight": "bold",
                        "align": "end",
                        "color": "#333333"
                      }
                    ]
                  },
                  ...(!hideCommissionForSender ? [
                    {
                      "type": "box",
                      "layout": "horizontal",
                      "margin": "xs",
                      "contents": [
                        {
                          "type": "text",
                          "text": "💸 ค่าคอม:",
                          "size": "sm",
                          "color": "#555555"
                        },
                        {
                          "type": "text",
                          "text": `฿${roundedTotalCommission.toLocaleString('th-TH')}`,
                          "size": "sm",
                          "weight": "bold",
                          "align": "end",
                          "color": "#666666"
                        }
                      ]
                    },
                    {
                      "type": "box",
                      "layout": "horizontal",
                      "margin": "xs",
                      "contents": [
                        {
                          "type": "text",
                          "text": "💵 ยอดคงเหลือ:",
                          "size": "sm",
                          "color": "#555555"
                        },
                        {
                          "type": "text",
                          "text": `฿${roundedLeftAmount.toLocaleString('th-TH')}`,
                          "size": "sm",
                          "weight": "bold",
                          "align": "end",
                          "color": "#333333"
                        }
                      ]
                    }
                  ] : []),
                  {
                    "type": "box",
                    "layout": "horizontal",
                    "margin": "xs",
                    "contents": [
                      {
                        "type": "text",
                        "text": "🏆 ยอดถูกทั้งหมด:",
                        "size": "sm",
                        "weight": "bold",
                        "color": "#ef4444"
                      },
                      {
                        "type": "text",
                        "text": `฿${roundedTotalWin.toLocaleString('th-TH')}`,
                        "size": "sm",
                        "weight": "bold",
                        "align": "end",
                        "color": "#ef4444"
                      }
                    ]
                  },
                  ...(!isSingleMember ? [
                    {
                      "type": "box",
                      "layout": "horizontal",
                      "margin": "xs",
                      "contents": [
                        {
                          "type": "text",
                          "text": "📤 ยอดตีออกสุทธิ:",
                          "size": "sm",
                          "color": "#555555"
                        },
                        {
                          "type": "text",
                          "text": outgoingFormatted,
                          "size": "sm",
                          "weight": "bold",
                          "align": "end",
                          "color": outgoingColor
                        }
                      ]
                    }
                  ] : []),
                  {
                    "type": "separator",
                    "margin": "sm",
                    "color": "#dddddd"
                  },
                  {
                    "type": "box",
                    "layout": "horizontal",
                    "margin": "sm",
                    "contents": [
                      {
                        "type": "text",
                        "text": "⚖️ กำไรสุทธิ:",
                        "size": "sm",
                        "weight": "bold",
                        "color": "#111111"
                      },
                      {
                        "type": "text",
                        "text": netFormatted,
                        "size": "sm",
                        "weight": "bold",
                        "align": "end",
                        "color": netColor
                      }
                    ]
                  },
                  ...buildTransferBankFlexContents(totalTransferBankInfo)
                ];
              } else {
                const unannouncedDealerBankInfo = (showTotalDealerBank && isSingleMember && !hideCommissionForSender && targetIdForSubmissions)
                  ? await fetchTransferBankAccount(supabase, {
                      dealerId: activeRound.dealer_id || dealerId,
                      memberUserId: targetIdForSubmissions,
                      memberNet: -1
                    })
                  : null;
                const unannouncedDealerBankText = formatTransferBankText(unannouncedDealerBankInfo);

                summaryText += `--------------------------\n`;
                summaryText += `💰 ยอดรวมทั้งหมด: ฿${roundedGrandTotal.toLocaleString('th-TH')}\n`;
                if (!hideCommissionForSender) {
                  summaryText += `💸 ค่าคอม: ฿${roundedTotalCommission.toLocaleString('th-TH')}\n`;
                  summaryText += `💵 ยอดสุทธิคงเหลือ: ฿${roundedLeftAmount.toLocaleString('th-TH')}`;
                }
                if (unannouncedDealerBankText) {
                  summaryText += `\n${unannouncedDealerBankText}`;
                }

                footerBoxContents = [
                  {
                    "type": "box",
                    "layout": "horizontal",
                    "contents": [
                      {
                        "type": "text",
                        "text": "💰 ยอดรวมทั้งหมด:",
                        "size": "sm",
                        "color": "#555555"
                      },
                      {
                        "type": "text",
                        "text": `฿${roundedGrandTotal.toLocaleString('th-TH')}`,
                        "size": "sm",
                        "weight": "bold",
                        "align": "end",
                        "color": "#333333"
                      }
                    ]
                  },
                  ...(!hideCommissionForSender ? [
                    {
                      "type": "box",
                      "layout": "horizontal",
                      "margin": "xs",
                      "contents": [
                        {
                          "type": "text",
                          "text": "💸 ค่าคอม:",
                          "size": "sm",
                          "color": "#555555"
                        },
                        {
                          "type": "text",
                          "text": `฿${roundedTotalCommission.toLocaleString('th-TH')}`,
                          "size": "sm",
                          "weight": "bold",
                          "align": "end",
                          "color": "#666666"
                        }
                      ]
                    },
                    {
                      "type": "separator",
                      "margin": "sm",
                      "color": "#dddddd"
                    },
                    {
                      "type": "box",
                      "layout": "horizontal",
                      "margin": "sm",
                      "contents": [
                        {
                          "type": "text",
                          "text": "💵 ยอดสุทธิคงเหลือ:",
                          "size": "sm",
                          "weight": "bold",
                          "color": "#111111"
                        },
                        {
                          "type": "text",
                          "text": `฿${roundedLeftAmount.toLocaleString('th-TH')}`,
                          "size": "sm",
                          "weight": "bold",
                          "align": "end",
                          "color": "#4A2E80"
                        }
                      ]
                    }
                  ] : []),
                  ...buildTransferBankFlexContents(unannouncedDealerBankInfo)
                ];
              }

              const flexMessage = {
                "type": "flex",
                "altText": summaryText.trim().length > 390 ? summaryText.trim().slice(0, 387) + '...' : summaryText.trim(),
                "contents": {
                  "type": "bubble",
                  "size": "giga",
                  "header": {
                    "type": "box",
                    "layout": "vertical",
                    "backgroundColor": "#4A2E80",
                    "paddingAll": "lg",
                    "contents": headerContents
                  },
                  "body": {
                    "type": "box",
                    "layout": "vertical",
                    "paddingAll": "md",
                    "contents": bubbleBodyContents
                  },
                  "footer": {
                    "type": "box",
                    "layout": "vertical",
                    "contents": [
                      {
                        "type": "box",
                        "layout": "vertical",
                        "backgroundColor": "#f8f9fa",
                        "paddingAll": "md",
                        "cornerRadius": "md",
                        "contents": footerBoxContents
                      }
                    ]
                  }
                }
              };

              await sendLineReply(replyToken, flexMessage);
              continue;
            }

            // ─── COMMAND: /ยอดเหลือ ───
            if (text.startsWith('/ยอดเหลือ')) {
              if (showOwnOnly || (!permissions.can_view_total && !permissions.can_view_stats)) {
                await sendLineReply(replyToken, `❌ คุณไม่มีสิทธิ์เข้าถึงรายงานยอดเหลือ`);
                continue;
              }

              const rawSearchArg = text.substring('/ยอดเหลือ'.length).trim();
              const parsed = parseMemberAndRoundDateParam(rawSearchArg);
              const requestedRoundDate = parsed?.dateStr || null;
              const rawDateParam = parsed?.rawDate || '';
              const requestedSession = parsed?.sessionNumber || null;

              const targetLotteryType = groupLink ? (groupLink.lottery_type || 'thai') : (privateSession?.lottery_type || 'lao');

              let activeRound: any = null;
              if (requestedRoundDate || requestedSession) {
                const { data: recentRounds } = await supabase
                  .from('lottery_rounds')
                  .select('id, round_date, open_time, close_time, session_number, status, is_result_announced, winning_numbers, lottery_type, lottery_name, dealer_id, set_prices')
                  .eq('dealer_id', dealerId)
                  .eq('lottery_type', targetLotteryType)
                  .is('dealer_deleted_at', null)
                  .is('audit_locked_at', null)
                  .order('created_at', { ascending: false })
                  .limit(100);

                const targetDate = requestedRoundDate || getRoundBkkDateStr((recentRounds || [])[0]) || getRoundBkkDateStr({ close_time: new Date().toISOString() })!;
                const dateRound = findRoundByDate(recentRounds || [], targetDate, requestedSession);
                if (!dateRound) {
                  const sessionHint = requestedSession ? ` รอบที่ ${requestedSession}` : '';
                  await sendLineReply(replyToken, `❌ ไม่พบงวดหวย ${targetLotteryType.toUpperCase()} ของวันที่ ${rawDateParam || targetDate}${sessionHint}\n(งวดอาจถูกลบไปแล้ว หรือยังไม่ได้สร้างงวดของวันนั้น)`);
                  continue;
                }
                activeRound = dateRound;
              } else {
                const { data: latestRound } = await supabase
                  .from('lottery_rounds')
                  .select('id, round_date, close_time, status, is_result_announced, winning_numbers, lottery_type, lottery_name, dealer_id, set_prices')
                  .eq('dealer_id', dealerId)
                  .eq('lottery_type', targetLotteryType)
                  .in('status', ['open', 'closed', 'announced'])
                  .is('dealer_deleted_at', null)
        .is('audit_locked_at', null)
                  .order('created_at', { ascending: false })
                  .limit(1)
                  .maybeSingle();

                if (!latestRound) {
                  await sendLineReply(replyToken, `❌ ไม่มีงวดที่กำลังเปิดรับแทงสำหรับหวยประเภท ${targetLotteryType.toUpperCase()}`);
                  continue;
                }
                activeRound = latestRound;
              }

              let submissions: any[] = [];
              try {
                submissions = await fetchAllSubmissions(activeRound.id);
              } catch (err) {
                console.error("Error fetching submissions for /ยอดเหลือ:", err);
                await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาดในการดึงข้อมูลโพย`);
                continue;
              }

              const { data: transfersData, error: trErr } = await fetchAllRows((from, to) =>
                supabase
                  .from('bet_transfers')
                  .select('bet_type, numbers, amount, status, created_at')
                  .eq('round_id', activeRound.id)
                  .order('created_at', { ascending: false })
                  .range(from, to)
              );

              if (trErr) {
                console.error("Error fetching transfers for /ยอดเหลือ:", trErr);
                await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาดในการดึงข้อมูลตีออก`);
                continue;
              }

              const activeTransfers = (transfersData || []).filter((t: any) => t.status !== 'returned');

              // Fetch user_settings for dynamic commission calculation
              const subUserIds = [...new Set((submissions || []).map((s: any) => s.user_id).filter(Boolean))];
              const userSettingsMap: Record<string, any> = {};
              if (subUserIds.length > 0) {
                const roundDealerId = activeRound.dealer_id || dealerId;
                let settingsQuery = supabase
                  .from('user_settings')
                  .select('*')
                  .in('user_id', subUserIds);
                if (roundDealerId) {
                  settingsQuery = settingsQuery.eq('dealer_id', roundDealerId);
                }
                const { data: settingsData } = await settingsQuery;
                (settingsData || []).forEach((s: any) => {
                  userSettingsMap[s.user_id] = s;
                });
              }

              let roundWinningNumbers = activeRound?.winning_numbers;
              if (typeof roundWinningNumbers === 'string') {
                try {
                  roundWinningNumbers = JSON.parse(roundWinningNumbers);
                } catch (_) {}
              }
              const isAnnounced = (activeRound?.status === 'announced' || activeRound?.is_result_announced === true) && !!roundWinningNumbers && Object.keys(roundWinningNumbers).length > 0;
              const setPrice = activeRound?.set_prices?.['4_top'] || 120;
              const roundNumberLimits = isAnnounced ? await fetchActiveNumberLimits(activeRound.id) : [];

              // Group submissions by lookupKey = `${lookupBetType}|${normNum}`
              interface RetainedSubItem {
                bet_type: string;
                amt: number;
                comm: number;
                isWin: boolean;
                winPrize: number;
              }
              const numberSoldMap: Record<string, {
                bet_type: string;
                numbers: string;
                totalAmt: number;
                items: RetainedSubItem[];
              }> = {};

              (submissions || []).forEach((s: any) => {
                const amt = Number(s.amount || 0);
                if (amt <= 0) return;
                const uSetting = userSettingsMap[s.user_id];
                const comm = (s.commission_amount != null && !isNaN(Number(s.commission_amount)))
                  ? Number(s.commission_amount)
                  : calculateSubmissionCommission(s, targetLotteryType, uSetting, activeRound).commission;

                let win = 0;
                let isWin = false;
                if (isAnnounced) {
                  if (s.is_winner) {
                    if (s.bet_type === '4_set' || s.bet_type === '4_top') {
                      win = s.prize_amount != null ? Number(s.prize_amount) : 0;
                    } else {
                      win = s.prize_amount != null ? Number(s.prize_amount) : 0;
                    }
                  }
                  if (win === 0 && roundWinningNumbers) {
                    const winResult = checkTransferWin(
                      s.bet_type,
                      s.numbers,
                      roundWinningNumbers,
                      activeRound.lottery_type,
                      amt,
                      setPrice,
                      DEFAULT_4_SET_SETTINGS.prizes
                    );
                    if (winResult.wins) {
                      win = calculateFallbackSubmissionWin({
                        sub: s,
                        basePayout: winResult.payout,
                        numberLimits: roundNumberLimits
                      });
                    }
                  }
                  if (win > 0 || s.is_winner) isWin = true;
                }

                const normNum = normalizeNumber(s.numbers, s.bet_type);
                const lookupBetType = getLimitLookupBetType(s.bet_type);
                const key = `${lookupBetType}|${normNum}`;

                if (!numberSoldMap[key]) {
                  numberSoldMap[key] = {
                    bet_type: s.bet_type,
                    numbers: normNum,
                    totalAmt: 0,
                    items: []
                  };
                }
                numberSoldMap[key].totalAmt += amt;
                numberSoldMap[key].items.push({
                  bet_type: s.bet_type,
                  amt,
                  comm,
                  isWin,
                  winPrize: win
                });
              });

              // Aggregate active transfers by same key
              const transferAmountMap: Record<string, number> = {};
              (activeTransfers || []).forEach((t: any) => {
                const amt = Number(t.amount || 0);
                if (amt <= 0) return;
                const normNum = normalizeNumber(t.numbers, t.bet_type);
                const lookupBetType = getLimitLookupBetType(t.bet_type);
                const key = `${lookupBetType}|${normNum}`;
                transferAmountMap[key] = (transferAmountMap[key] || 0) + amt;
              });

              // Calculate retained amounts per bet_type
              interface RetainedSummary {
                amount: number;
                commission: number;
                winBetAmount: number;
                winPrizeAmount: number;
                totalSets: number;
                winSets: number;
              }
              const betTypeSummaries: Record<string, RetainedSummary> = {};
              let grandTotal = 0;
              let totalCommission = 0;
              let totalWin = 0;

              for (const [key, soldGroup] of Object.entries(numberSoldMap)) {
                const transferredAmt = transferAmountMap[key] || 0;
                const retainedAmt = Math.max(0, soldGroup.totalAmt - transferredAmt);
                if (retainedAmt <= 0) continue; // All transferred out

                const retainRatio = soldGroup.totalAmt > 0 ? (retainedAmt / soldGroup.totalAmt) : 0;
                const betType = soldGroup.bet_type;

                if (!betTypeSummaries[betType]) {
                  betTypeSummaries[betType] = {
                    amount: 0,
                    commission: 0,
                    winBetAmount: 0,
                    winPrizeAmount: 0,
                    totalSets: 0,
                    winSets: 0
                  };
                }

                const numSets = betType === '4_set' ? Math.max(1, Math.round(retainedAmt / setPrice)) : 0;
                betTypeSummaries[betType].amount += retainedAmt;
                if (betType === '4_set') {
                  betTypeSummaries[betType].totalSets += numSets;
                }

                soldGroup.items.forEach(item => {
                  const itemRetainedAmt = item.amt * retainRatio;
                  const itemRetainedComm = item.comm * retainRatio;
                  betTypeSummaries[betType].commission += itemRetainedComm;
                  totalCommission += itemRetainedComm;

                  if (item.isWin) {
                    const itemRetainedWin = item.winPrize * retainRatio;
                    betTypeSummaries[betType].winBetAmount += itemRetainedAmt;
                    betTypeSummaries[betType].winPrizeAmount += itemRetainedWin;
                    if (betType === '4_set') {
                      betTypeSummaries[betType].winSets += numSets;
                    }
                    totalWin += itemRetainedWin;
                  }
                });

                grandTotal += retainedAmt;
              }

              const BET_TYPE_ORDER: Record<string, number> = {
                'run_top': 10,
                'run_bottom': 20,
                'pak_top': 30,
                'front_top_1': 31,
                'middle_top_1': 32,
                'back_top_1': 33,
                'pak_bottom': 40,
                'front_bottom_1': 41,
                'back_bottom_1': 42,
                '2_top': 50,
                '2_back': 51,
                '2_front': 60,
                '2_front_single': 61,
                '2_center': 70,
                '2_spread': 71,
                '2_tang': 72,
                '2_run': 80,
                '2_teng': 81,
                '2_have': 82,
                '2_bottom': 90,
                '3_top': 100,
                '3_straight': 101,
                '6_top': 102,
                '3_tod': 110,
                '3_tod_single': 111,
                '3_bottom': 120,
                '3_front': 121,
                '3_back': 122,
                '4_float': 130,
                '5_float': 140,
                '4_set': 150,
                '4_top': 151,
                '4_tod': 152
              };

              const sortedBetEntries = Object.entries(betTypeSummaries).sort(([typeA], [typeB]) => {
                const orderA = BET_TYPE_ORDER[typeA] ?? 999;
                const orderB = BET_TYPE_ORDER[typeB] ?? 999;
                return orderA - orderB;
              });

              const LABELS: Record<string, string> = {
                'run_top': 'ลอยบน',
                'run_bottom': 'ลอยล่าง',
                'pak_top': 'ปักบน',
                'front_top_1': 'ปักบน',
                'middle_top_1': 'ปักบน',
                'back_top_1': 'ปักบน',
                'pak_bottom': 'ปักล่าง',
                'front_bottom_1': 'ปักล่าง',
                'back_bottom_1': 'ปักล่าง',
                '2_top': '2 ตัวบน',
                '2_back': '2 ตัวบน',
                '2_front': '2 ตัวหน้า',
                '2_front_single': '2 ตัวหน้า',
                '2_center': '2 ตัวถ่าง',
                '2_spread': '2 ตัวถ่าง',
                '2_tang': '2 ตัวถ่าง',
                '2_run': '2 ตัวลอย',
                '2_teng': '2 ตัวลอย',
                '2_have': '2 ตัวลอย',
                '2_bottom': '2 ตัวล่าง',
                '3_top': targetLotteryType === 'lao' || targetLotteryType === 'hanoi' ? '3 ตัวตรง' : '3 ตัวบน',
                '3_straight': targetLotteryType === 'lao' || targetLotteryType === 'hanoi' ? '3 ตัวตรง' : '3 ตัวบน',
                '6_top': '6 ตัวบน',
                '3_tod': '3 ตัวโต๊ด',
                '3_tod_single': '3 ตัวโต๊ด',
                '3_bottom': '3 ตัวล่าง',
                '3_front': '3 ตัวหน้า',
                '3_back': '3 ตัวหลัง',
                '4_float': '4 ตัวลอย',
                '5_float': '5 ตัวลอย',
                '4_set': '4 ตัวชุด', '4_a1': '4 ตัว A1', '4_b1': '4 ตัว B1', '4_c1': '4 ตัว C1', '4_small': '4 ตัวเล็ก (ล)', '4_big': '4 ตัวใหญ่ (ญ)',
                '4_top': '4 ตัวบน',
                '4_tod': '4 ตัวโต๊ด'
              };

              const lotteryTypeName = activeRound?.lottery_name || LOTTERY_TYPE_NAMES[targetLotteryType] || (LOTTERY_TYPE_NAMES[activeRound?.lottery_type] || targetLotteryType.toUpperCase());
              const headerTitle = `📊 ยอดเหลือหลังตีออก`;
              let summaryText = `${headerTitle}\n`;
              summaryText += `งวดวันที่: ${getRoundDisplayDate(activeRound, false)} (${lotteryTypeName})\n`;
              summaryText += `--------------------------\n`;

              const headerContents = [
                {
                  "type": "text",
                  "text": headerTitle,
                  "weight": "bold",
                  "size": "md",
                  "color": "#ffffff"
                },
                {
                  "type": "text",
                  "text": `งวดวันที่: ${getRoundDisplayDate(activeRound, false)} (${lotteryTypeName})`,
                  "size": "xs",
                  "color": "#e1d9f0",
                  "margin": "xs"
                }
              ];

              const bubbleBodyContents: any[] = [];

              if (sortedBetEntries.length === 0) {
                const noBetsMsg = `ไม่มีรายการยอดเหลือจากการตีออกค่ะ 🎉\n(ตีออกไปทั้งหมดแล้ว หรือยังไม่มียอดส่ง)`;
                summaryText += `${noBetsMsg}\n`;
                bubbleBodyContents.push({
                  "type": "text",
                  "text": noBetsMsg,
                  "size": "sm",
                  "color": "#888888",
                  "align": "center",
                  "margin": "md",
                  "wrap": true
                });
              } else {
                for (const [type, summary] of sortedBetEntries) {
                  const roundedSum = Math.round(summary.amount);
                  const roundedWinBet = Math.round(summary.winBetAmount);
                  const roundedWinPrize = Math.round(summary.winPrizeAmount);

                  const commFormatted = summary.commission % 1 !== 0
                    ? summary.commission.toLocaleString('th-TH', { minimumFractionDigits: 1, maximumFractionDigits: 2 })
                    : summary.commission.toLocaleString('th-TH');

                  const commText = `ค่าคอม: ฿${commFormatted}`;
                  const typeName = LABELS[type] || type;

                  if (isAnnounced) {
                    const betText = type === '4_set'
                      ? `แทง ${summary.totalSets.toLocaleString('th-TH')} ชุด/฿${roundedSum.toLocaleString('th-TH')}`
                      : `แทง ฿${roundedSum.toLocaleString('th-TH')}`;

                    const winText = type === '4_set'
                      ? `ถูก ${summary.winSets.toLocaleString('th-TH')} ชุด/฿${roundedWinPrize.toLocaleString('th-TH')}`
                      : `ถูก ฿${roundedWinBet.toLocaleString('th-TH')}/฿${roundedWinPrize.toLocaleString('th-TH')}`;

                    summaryText += `${typeName}: ${betText} (${commText}) ${winText}\n`;

                    bubbleBodyContents.push({
                      "type": "box",
                      "layout": "vertical",
                      "margin": "md",
                      "contents": [
                        {
                          "type": "box",
                          "layout": "horizontal",
                          "contents": [
                            {
                              "type": "text",
                              "text": typeName,
                              "size": "sm",
                              "color": "#333333",
                              "weight": "bold",
                              "flex": 5
                            },
                            {
                              "type": "text",
                              "text": betText,
                              "size": "sm",
                              "weight": "bold",
                              "align": "end",
                              "color": "#333333",
                              "flex": 7
                            }
                          ]
                        },
                        {
                          "type": "box",
                          "layout": "horizontal",
                          "margin": "xs",
                          "contents": [
                            {
                              "type": "text",
                              "text": commText,
                              "size": "xs",
                              "color": "#666666",
                              "flex": 5
                            },
                            {
                              "type": "text",
                              "text": winText,
                              "size": "xs",
                              "align": "end",
                              "weight": "regular",
                              "color": roundedWinPrize > 0 ? "#ef4444" : "#888888",
                              "flex": 7
                            }
                          ]
                        }
                      ]
                    });
                  } else {
                    const unannouncedBetText = type === '4_set'
                      ? `${summary.totalSets.toLocaleString('th-TH')} ชุด/฿${roundedSum.toLocaleString('th-TH')}`
                      : `฿${roundedSum.toLocaleString('th-TH')}`;

                    summaryText += `${typeName}: ${unannouncedBetText} (${commText})\n`;

                    bubbleBodyContents.push({
                      "type": "box",
                      "layout": "vertical",
                      "margin": "md",
                      "contents": [
                        {
                          "type": "box",
                          "layout": "horizontal",
                          "contents": [
                            {
                              "type": "text",
                              "text": typeName,
                              "size": "sm",
                              "color": "#333333",
                              "weight": "bold",
                              "flex": 5
                            },
                            {
                              "type": "text",
                              "text": unannouncedBetText,
                              "size": "sm",
                              "weight": "bold",
                              "align": "end",
                              "color": "#333333",
                              "flex": 7
                            }
                          ]
                        },
                        {
                          "type": "box",
                          "layout": "horizontal",
                          "margin": "xs",
                          "contents": [
                            {
                              "type": "text",
                              "text": commText,
                              "size": "xs",
                              "color": "#666666"
                            }
                          ]
                        }
                      ]
                    });
                  }
                }
              }

              const roundedGrandTotal = Math.round(grandTotal);
              const roundedTotalCommission = Math.round(totalCommission);
              const roundedLeftAmount = roundedGrandTotal - roundedTotalCommission;
              const roundedTotalWin = Math.round(totalWin);

              let footerBoxContents: any[] = [];

              if (isAnnounced) {
                const heldNetProfit = roundedLeftAmount - roundedTotalWin;
                const netSign = heldNetProfit > 0 ? '+' : (heldNetProfit < 0 ? '-' : '');
                const netFormatted = heldNetProfit === 0 ? '฿0' : `${netSign}฿${Math.abs(heldNetProfit).toLocaleString('th-TH')}`;
                const netColor = heldNetProfit >= 0 ? '#10b981' : '#ef4444';

                summaryText += `--------------------------\n`;
                summaryText += `💰 ยอดรวมทั้งหมด: ฿${roundedGrandTotal.toLocaleString('th-TH')}\n`;
                summaryText += `💸 ค่าคอม: ฿${roundedTotalCommission.toLocaleString('th-TH')}\n`;
                summaryText += `💵 ยอดคงเหลือ: ฿${roundedLeftAmount.toLocaleString('th-TH')}\n`;
                summaryText += `🏆 ยอดถูกทั้งหมด: ฿${roundedTotalWin.toLocaleString('th-TH')}\n`;
                summaryText += `⚖️ กำไรสุทธิ (ถือสู้): ${netFormatted}`;

                footerBoxContents = [
                  {
                    "type": "box",
                    "layout": "horizontal",
                    "contents": [
                      { "type": "text", "text": "💰 ยอดรวมทั้งหมด:", "size": "sm", "color": "#555555" },
                      { "type": "text", "text": `฿${roundedGrandTotal.toLocaleString('th-TH')}`, "size": "sm", "weight": "bold", "align": "end", "color": "#333333" }
                    ]
                  },
                  {
                    "type": "box",
                    "layout": "horizontal",
                    "margin": "xs",
                    "contents": [
                      { "type": "text", "text": "💸 ค่าคอม:", "size": "sm", "color": "#555555" },
                      { "type": "text", "text": `฿${roundedTotalCommission.toLocaleString('th-TH')}`, "size": "sm", "weight": "bold", "align": "end", "color": "#666666" }
                    ]
                  },
                  {
                    "type": "box",
                    "layout": "horizontal",
                    "margin": "xs",
                    "contents": [
                      { "type": "text", "text": "💵 ยอดคงเหลือ:", "size": "sm", "color": "#555555" },
                      { "type": "text", "text": `฿${roundedLeftAmount.toLocaleString('th-TH')}`, "size": "sm", "weight": "bold", "align": "end", "color": "#333333" }
                    ]
                  },
                  {
                    "type": "box",
                    "layout": "horizontal",
                    "margin": "xs",
                    "contents": [
                      { "type": "text", "text": "🏆 ยอดถูกทั้งหมด:", "size": "sm", "weight": "bold", "color": "#ef4444" },
                      { "type": "text", "text": `฿${roundedTotalWin.toLocaleString('th-TH')}`, "size": "sm", "weight": "bold", "align": "end", "color": "#ef4444" }
                    ]
                  },
                  {
                    "type": "separator",
                    "margin": "sm",
                    "color": "#dddddd"
                  },
                  {
                    "type": "box",
                    "layout": "horizontal",
                    "margin": "sm",
                    "contents": [
                      { "type": "text", "text": "⚖️ กำไรสุทธิ (ถือสู้):", "size": "sm", "weight": "bold", "color": "#111111" },
                      { "type": "text", "text": netFormatted, "size": "sm", "weight": "bold", "align": "end", "color": netColor }
                    ]
                  }
                ];
              } else {
                summaryText += `--------------------------\n`;
                summaryText += `💰 ยอดรวมทั้งหมด: ฿${roundedGrandTotal.toLocaleString('th-TH')}\n`;
                summaryText += `💸 ค่าคอม: ฿${roundedTotalCommission.toLocaleString('th-TH')}\n`;
                summaryText += `💵 ยอดสุทธิคงเหลือ: ฿${roundedLeftAmount.toLocaleString('th-TH')}`;

                footerBoxContents = [
                  {
                    "type": "box",
                    "layout": "horizontal",
                    "contents": [
                      { "type": "text", "text": "💰 ยอดรวมทั้งหมด:", "size": "sm", "color": "#555555" },
                      { "type": "text", "text": `฿${roundedGrandTotal.toLocaleString('th-TH')}`, "size": "sm", "weight": "bold", "align": "end", "color": "#333333" }
                    ]
                  },
                  {
                    "type": "box",
                    "layout": "horizontal",
                    "margin": "xs",
                    "contents": [
                      { "type": "text", "text": "💸 ค่าคอม:", "size": "sm", "color": "#555555" },
                      { "type": "text", "text": `฿${roundedTotalCommission.toLocaleString('th-TH')}`, "size": "sm", "weight": "bold", "align": "end", "color": "#666666" }
                    ]
                  },
                  {
                    "type": "separator",
                    "margin": "sm",
                    "color": "#dddddd"
                  },
                  {
                    "type": "box",
                    "layout": "horizontal",
                    "margin": "sm",
                    "contents": [
                      { "type": "text", "text": "💵 ยอดสุทธิคงเหลือ:", "size": "sm", "weight": "bold", "color": "#111111" },
                      { "type": "text", "text": `฿${roundedLeftAmount.toLocaleString('th-TH')}`, "size": "sm", "weight": "bold", "align": "end", "color": "#4A2E80" }
                    ]
                  }
                ];
              }

              const flexMessage = {
                "type": "flex",
                "altText": summaryText.trim().length > 390 ? summaryText.trim().slice(0, 387) + '...' : summaryText.trim(),
                "contents": {
                  "type": "bubble",
                  "size": "giga",
                  "header": {
                    "type": "box",
                    "layout": "vertical",
                    "backgroundColor": "#4A2E80",
                    "paddingAll": "lg",
                    "contents": headerContents
                  },
                  "body": {
                    "type": "box",
                    "layout": "vertical",
                    "paddingAll": "md",
                    "contents": bubbleBodyContents
                  },
                  "footer": {
                    "type": "box",
                    "layout": "vertical",
                    "contents": [
                      {
                        "type": "box",
                        "layout": "vertical",
                        "backgroundColor": "#f8f9fa",
                        "paddingAll": "md",
                        "cornerRadius": "md",
                        "contents": footerBoxContents
                      }
                    ]
                  }
                }
              };

              await sendLineReply(replyToken, flexMessage);
              continue;
            }

            // ─── COMMAND: /ยอดเกิน ───
            if (text.startsWith('/ยอดเกิน')) {
              if (showOwnOnly || (!permissions.can_view_excess && !permissions.can_view_total)) {
                await sendLineReply(replyToken, `❌ คุณไม่มีสิทธิ์เข้าถึงรายงานยอดเกินอั้น`);
                continue;
              }

              const rawSearchArg = text.substring('/ยอดเกิน'.length).trim();
              const parsed = parseMemberAndRoundDateParam(rawSearchArg);
              const requestedRoundDate = parsed?.dateStr || null;
              const rawDateParam = parsed?.rawDate || '';
              const requestedSession = parsed?.sessionNumber || null;

              const targetLotteryType = groupLink ? (groupLink.lottery_type || 'thai') : (privateSession?.lottery_type || 'lao');

              let activeRound: any = null;
              if (requestedRoundDate || requestedSession) {
                const { data: recentRounds } = await supabase
                  .from('lottery_rounds')
                  .select('id, round_date, open_time, close_time, session_number, status, is_result_announced, winning_numbers, lottery_type, lottery_name, dealer_id, set_prices')
                  .eq('dealer_id', dealerId)
                  .eq('lottery_type', targetLotteryType)
                  .is('dealer_deleted_at', null)
                  .is('audit_locked_at', null)
                  .order('created_at', { ascending: false })
                  .limit(100);

                const targetDate = requestedRoundDate || getRoundBkkDateStr((recentRounds || [])[0]) || getRoundBkkDateStr({ close_time: new Date().toISOString() })!;
                const dateRound = findRoundByDate(recentRounds || [], targetDate, requestedSession);
                if (!dateRound) {
                  const sessionHint = requestedSession ? ` รอบที่ ${requestedSession}` : '';
                  await sendLineReply(replyToken, `❌ ไม่พบงวดหวย ${targetLotteryType.toUpperCase()} ของวันที่ ${rawDateParam || targetDate}${sessionHint}\n(งวดอาจถูกลบไปแล้ว หรือยังไม่ได้สร้างงวดของวันนั้น)`);
                  continue;
                }
                activeRound = dateRound;
              } else {
                const { data: latestRound } = await supabase
                  .from('lottery_rounds')
                  .select('id, round_date, close_time, status, is_result_announced, winning_numbers, lottery_type, lottery_name, dealer_id, set_prices')
                  .eq('dealer_id', dealerId)
                  .eq('lottery_type', targetLotteryType)
                  .in('status', ['open', 'closed', 'announced'])
                  .is('dealer_deleted_at', null)
        .is('audit_locked_at', null)
                  .order('created_at', { ascending: false })
                  .limit(1)
                  .maybeSingle();

                if (!latestRound) {
                  await sendLineReply(replyToken, `❌ ไม่มีงวดที่กำลังเปิดรับแทงสำหรับหวยประเภท ${targetLotteryType.toUpperCase()}`);
                  continue;
                }
                activeRound = latestRound;
              }

              const excessItems = await calculateRoundExcess(activeRound.id);

              let submissions: any[] = [];
              try {
                submissions = await fetchAllSubmissions(activeRound.id);
              } catch (err) {
                console.error("Error fetching submissions for /ยอดเกิน:", err);
              }

              // Fetch user_settings for commission calculation
              const subUserIds = [...new Set((submissions || []).map((s: any) => s.user_id).filter(Boolean))];
              const userSettingsMap: Record<string, any> = {};
              if (subUserIds.length > 0) {
                const roundDealerId = activeRound.dealer_id || dealerId;
                let settingsQuery = supabase
                  .from('user_settings')
                  .select('*')
                  .in('user_id', subUserIds);
                if (roundDealerId) {
                  settingsQuery = settingsQuery.eq('dealer_id', roundDealerId);
                }
                const { data: settingsData } = await settingsQuery;
                (settingsData || []).forEach((s: any) => {
                  userSettingsMap[s.user_id] = s;
                });
              }

              // Calculate commission totals per bet_type from submissions
              const betTypeCommTotals: Record<string, { totalAmt: number; totalComm: number }> = {};
              (submissions || []).forEach((s: any) => {
                const amt = Number(s.amount || 0);
                if (amt <= 0) return;
                const uSetting = userSettingsMap[s.user_id];
                const comm = (s.commission_amount != null && !isNaN(Number(s.commission_amount)))
                  ? Number(s.commission_amount)
                  : calculateSubmissionCommission(s, targetLotteryType, uSetting, activeRound).commission;
                if (!betTypeCommTotals[s.bet_type]) {
                  betTypeCommTotals[s.bet_type] = { totalAmt: 0, totalComm: 0 };
                }
                betTypeCommTotals[s.bet_type].totalAmt += amt;
                betTypeCommTotals[s.bet_type].totalComm += comm;
              });

              const setPrice = activeRound?.set_prices?.['4_top'] || 120;

              interface ExcessSummary {
                amount: number;
                commission: number;
                totalSets: number;
              }
              const excessSummaries: Record<string, ExcessSummary> = {};
              let grandTotal = 0;
              let totalCommission = 0;

              (excessItems || []).forEach((item: ExcessItem) => {
                const amt = Number(item.amount || 0);
                if (amt <= 0) return;
                const betType = item.bet_type;

                if (!excessSummaries[betType]) {
                  excessSummaries[betType] = {
                    amount: 0,
                    commission: 0,
                    totalSets: 0
                  };
                }

                const numSets = betType === '4_set' ? Math.max(1, Math.round(amt / setPrice)) : 0;
                excessSummaries[betType].amount += amt;
                if (betType === '4_set') {
                  excessSummaries[betType].totalSets += numSets;
                }

                const commData = betTypeCommTotals[betType];
                let comm = 0;
                if (commData && commData.totalAmt > 0) {
                  comm = amt * (commData.totalComm / commData.totalAmt);
                } else {
                  const dummySub = { bet_type: betType, amount: amt, numbers: item.numbers };
                  const fallbackComm = calculateSubmissionCommission(dummySub, targetLotteryType, null, activeRound);
                  comm = fallbackComm.commission;
                }

                excessSummaries[betType].commission += comm;
                grandTotal += amt;
                totalCommission += comm;
              });

              const BET_TYPE_ORDER: Record<string, number> = {
                'run_top': 10,
                'run_bottom': 20,
                'pak_top': 30,
                'front_top_1': 31,
                'middle_top_1': 32,
                'back_top_1': 33,
                'pak_bottom': 40,
                'front_bottom_1': 41,
                'back_bottom_1': 42,
                '2_top': 50,
                '2_back': 51,
                '2_front': 60,
                '2_front_single': 61,
                '2_center': 70,
                '2_spread': 71,
                '2_tang': 72,
                '2_run': 80,
                '2_teng': 81,
                '2_have': 82,
                '2_bottom': 90,
                '3_top': 100,
                '3_straight': 101,
                '6_top': 102,
                '3_tod': 110,
                '3_tod_single': 111,
                '3_bottom': 120,
                '3_front': 121,
                '3_back': 122,
                '4_float': 130,
                '5_float': 140,
                '4_set': 150,
                '4_top': 151,
                '4_tod': 152
              };

              const sortedBetEntries = Object.entries(excessSummaries).sort(([typeA], [typeB]) => {
                const orderA = BET_TYPE_ORDER[typeA] ?? 999;
                const orderB = BET_TYPE_ORDER[typeB] ?? 999;
                return orderA - orderB;
              });

              const LABELS: Record<string, string> = {
                'run_top': 'ลอยบน',
                'run_bottom': 'ลอยล่าง',
                'pak_top': 'ปักบน',
                'front_top_1': 'ปักบน',
                'middle_top_1': 'ปักบน',
                'back_top_1': 'ปักบน',
                'pak_bottom': 'ปักล่าง',
                'front_bottom_1': 'ปักล่าง',
                'back_bottom_1': 'ปักล่าง',
                '2_top': '2 ตัวบน',
                '2_back': '2 ตัวบน',
                '2_front': '2 ตัวหน้า',
                '2_front_single': '2 ตัวหน้า',
                '2_center': '2 ตัวถ่าง',
                '2_spread': '2 ตัวถ่าง',
                '2_tang': '2 ตัวถ่าง',
                '2_run': '2 ตัวลอย',
                '2_teng': '2 ตัวลอย',
                '2_have': '2 ตัวลอย',
                '2_bottom': '2 ตัวล่าง',
                '3_top': targetLotteryType === 'lao' || targetLotteryType === 'hanoi' ? '3 ตัวตรง' : '3 ตัวบน',
                '3_straight': targetLotteryType === 'lao' || targetLotteryType === 'hanoi' ? '3 ตัวตรง' : '3 ตัวบน',
                '6_top': '6 ตัวบน',
                '3_tod': '3 ตัวโต๊ด',
                '3_tod_single': '3 ตัวโต๊ด',
                '3_bottom': '3 ตัวล่าง',
                '3_front': '3 ตัวหน้า',
                '3_back': '3 ตัวหลัง',
                '4_float': '4 ตัวลอย',
                '5_float': '5 ตัวลอย',
                '4_set': '4 ตัวชุด', '4_a1': '4 ตัว A1', '4_b1': '4 ตัว B1', '4_c1': '4 ตัว C1', '4_small': '4 ตัวเล็ก (ล)', '4_big': '4 ตัวใหญ่ (ญ)',
                '4_top': '4 ตัวบน',
                '4_tod': '4 ตัวโต๊ด'
              };

              const lotteryTypeName = activeRound?.lottery_name || LOTTERY_TYPE_NAMES[targetLotteryType] || (LOTTERY_TYPE_NAMES[activeRound?.lottery_type] || targetLotteryType.toUpperCase());
              const headerTitle = `⚠️ ยอดเกินอั้นคงเหลือ`;
              let summaryText = `${headerTitle}\n`;
              summaryText += `งวดวันที่: ${getRoundDisplayDate(activeRound, false)} (${lotteryTypeName})\n`;
              summaryText += `--------------------------\n`;

              const headerContents = [
                {
                  "type": "text",
                  "text": headerTitle,
                  "weight": "bold",
                  "size": "md",
                  "color": "#ffffff"
                },
                {
                  "type": "text",
                  "text": `งวดวันที่: ${getRoundDisplayDate(activeRound, false)} (${lotteryTypeName})`,
                  "size": "xs",
                  "color": "#e1d9f0",
                  "margin": "xs"
                }
              ];

              const bubbleBodyContents: any[] = [];

              if (sortedBetEntries.length === 0) {
                const noBetsMsg = `ไม่มียอดเกินอั้นค่ะ 🎉\n(ตัวเลขทั้งหมดอยู่ในเกณฑ์ หรือตีออกครบแล้ว)`;
                summaryText += `${noBetsMsg}\n`;
                bubbleBodyContents.push({
                  "type": "text",
                  "text": noBetsMsg,
                  "size": "sm",
                  "color": "#10b981",
                  "weight": "bold",
                  "align": "center",
                  "margin": "md",
                  "wrap": true
                });
              } else {
                for (const [type, summary] of sortedBetEntries) {
                  const roundedSum = Math.round(summary.amount);
                  const commFormatted = summary.commission % 1 !== 0
                    ? summary.commission.toLocaleString('th-TH', { minimumFractionDigits: 1, maximumFractionDigits: 2 })
                    : summary.commission.toLocaleString('th-TH');

                  const commText = `ค่าคอม: ฿${commFormatted}`;
                  const typeName = LABELS[type] || type;

                  const betText = type === '4_set'
                    ? `${summary.totalSets.toLocaleString('th-TH')} ชุด/฿${roundedSum.toLocaleString('th-TH')}`
                    : `฿${roundedSum.toLocaleString('th-TH')}`;

                  summaryText += `${typeName}: ${betText} (${commText})\n`;

                  bubbleBodyContents.push({
                    "type": "box",
                    "layout": "vertical",
                    "margin": "md",
                    "contents": [
                      {
                        "type": "box",
                        "layout": "horizontal",
                        "contents": [
                          {
                            "type": "text",
                            "text": typeName,
                            "size": "sm",
                            "color": "#333333",
                            "weight": "bold",
                            "flex": 5
                          },
                          {
                            "type": "text",
                            "text": betText,
                            "size": "sm",
                            "weight": "bold",
                            "align": "end",
                            "color": "#333333",
                            "flex": 7
                          }
                        ]
                      },
                      {
                        "type": "box",
                        "layout": "horizontal",
                        "margin": "xs",
                        "contents": [
                          {
                            "type": "text",
                            "text": commText,
                            "size": "xs",
                            "color": "#666666"
                          }
                        ]
                      }
                    ]
                  });
                }
              }

              const roundedGrandTotal = Math.round(grandTotal);
              const roundedTotalCommission = Math.round(totalCommission);
              const roundedLeftAmount = roundedGrandTotal - roundedTotalCommission;

              summaryText += `--------------------------\n`;
              summaryText += `💰 ยอดรวมทั้งหมด: ฿${roundedGrandTotal.toLocaleString('th-TH')}\n`;
              summaryText += `💸 ค่าคอม: ฿${roundedTotalCommission.toLocaleString('th-TH')}\n`;
              summaryText += `💵 ยอดสุทธิคงเหลือ: ฿${roundedLeftAmount.toLocaleString('th-TH')}`;

              const footerBoxContents = [
                {
                  "type": "box",
                  "layout": "horizontal",
                  "contents": [
                    { "type": "text", "text": "💰 ยอดรวมทั้งหมด:", "size": "sm", "color": "#555555" },
                    { "type": "text", "text": `฿${roundedGrandTotal.toLocaleString('th-TH')}`, "size": "sm", "weight": "bold", "align": "end", "color": "#333333" }
                  ]
                },
                {
                  "type": "box",
                  "layout": "horizontal",
                  "margin": "xs",
                  "contents": [
                    { "type": "text", "text": "💸 ค่าคอม:", "size": "sm", "color": "#555555" },
                    { "type": "text", "text": `฿${roundedTotalCommission.toLocaleString('th-TH')}`, "size": "sm", "weight": "bold", "align": "end", "color": "#666666" }
                  ]
                },
                {
                  "type": "separator",
                  "margin": "sm",
                  "color": "#dddddd"
                },
                {
                  "type": "box",
                  "layout": "horizontal",
                  "margin": "sm",
                  "contents": [
                    { "type": "text", "text": "💵 ยอดสุทธิคงเหลือ:", "size": "sm", "weight": "bold", "color": "#111111" },
                    { "type": "text", "text": `฿${roundedLeftAmount.toLocaleString('th-TH')}`, "size": "sm", "weight": "bold", "align": "end", "color": "#4A2E80" }
                  ]
                }
              ];

              const flexMessage = {
                "type": "flex",
                "altText": summaryText.trim().length > 390 ? summaryText.trim().slice(0, 387) + '...' : summaryText.trim(),
                "contents": {
                  "type": "bubble",
                  "size": "giga",
                  "header": {
                    "type": "box",
                    "layout": "vertical",
                    "backgroundColor": "#4A2E80",
                    "paddingAll": "lg",
                    "contents": headerContents
                  },
                  "body": {
                    "type": "box",
                    "layout": "vertical",
                    "paddingAll": "md",
                    "contents": bubbleBodyContents
                  },
                  "footer": {
                    "type": "box",
                    "layout": "vertical",
                    "contents": [
                      {
                        "type": "box",
                        "layout": "vertical",
                        "backgroundColor": "#f8f9fa",
                        "paddingAll": "md",
                        "cornerRadius": "md",
                        "contents": footerBoxContents
                      }
                    ]
                  }
                }
              };

              await sendLineReply(replyToken, flexMessage);
              continue;
            }

            // ─── COMMAND: /เลขเกิน หรือ /excess ───
            if (text.startsWith('/excess') || text.startsWith('/เลขเกิน')) {
              if (!permissions.can_view_excess) {
                await sendLineReply(replyToken, `❌ คุณไม่มีสิทธิ์เข้าถึงรายงานยอดเกินอั้น`);
                continue;
              }

              const isPdf = text.toLowerCase().split(/\s+/).includes('pdf');

              const { data: activeRound } = await supabase
                .from('lottery_rounds')
                .select('id, round_date, close_time, set_prices, lottery_type, lottery_name')
                .eq('dealer_id', dealerId)
                .eq('lottery_type', groupLink.lottery_type)
                .in('status', ['open', 'closed', 'announced'])
                .is('dealer_deleted_at', null)
        .is('audit_locked_at', null)
                .order('created_at', { ascending: false })
                .limit(1)
                .maybeSingle();

              if (!activeRound) {
                await sendLineReply(replyToken, `❌ ไม่มีงวดที่กำลังเปิดรับแทงสำหรับหวยประเภท ${groupLink.lottery_type.toUpperCase()}`);
                continue;
              }

              const excessItems = await calculateRoundExcess(activeRound.id);

              const LABELS: Record<string, string> = {
                '2_top': '2 ตัวบน',
                '2_bottom': '2 ตัวล่าง',
                '2_front': '2 ตัวหน้า',
                '2_center': '2 ตัวถ่าง',
                '2_spread': '2 ตัวถ่าง',
                '2_tang': '2 ตัวถ่าง',
                '2_run': '2 ตัวลอย',
                '2_teng': '2 ตัวลอย',
                '2_have': '2 ตัวลอย',
                '2_back': '2 ตัวบน',
                '2_front_single': '2 ตัวหน้า',
                '3_top': groupLink.lottery_type === 'lao' || groupLink.lottery_type === 'hanoi' ? '3 ตัวตรง' : '3 ตัวบน',
                '3_tod': '3 ตัวโต๊ด',
                '3_front': '3 ตัวหน้า',
                '3_back': '3 ตัวหลัง',
                '4_tod': '4 ตัวโต๊ด',
                '4_set': '4 ตัวชุด', '4_a1': '4 ตัว A1', '4_b1': '4 ตัว B1', '4_c1': '4 ตัว C1', '4_small': '4 ตัวเล็ก (ล)', '4_big': '4 ตัวใหญ่ (ญ)',
                '6_top': '6 ตัวบน',
                '4_float': '4 ตัวลอยแพ',
                '5_float': '5 ตัวลอยแพ',
                'run_top': 'ลอยบน',
                'run_bottom': 'ลอยล่าง'
              };

              const LOTTERY_NAMES: Record<string, string> = { 'thai': 'หวยไทย', 'lao': 'หวยลาว', 'hanoi': 'หวยฮานอย', 'stock': 'หวยหุ้น', 'yeekee': 'หวยยี่กี', 'other': 'อื่นๆ' };
              const lotteryDisplayName = activeRound.lottery_name || LOTTERY_NAMES[groupLink.lottery_type] || groupLink.lottery_type.toUpperCase();
              const roundDateStr = getRoundDisplayDate(activeRound, false);

              if (isPdf) {
                const pdfCategories: PDFCategory[] = [];
                let totalExcess = 0;
                if (excessItems.length > 0) {
                  // Group items by bet_type
                  const betTypeOrder = ['run_top', 'run_bottom', 'pak_top', 'pak_bottom', '2_top', '2_front', '2_center', '2_run', '2_bottom', '3_top', '3_tod', '3_front', '3_back', '3_bottom', '4_set', '4_top', '4_tod', '4_float', '5_float', '6_top'];
                  const grouped: Record<string, typeof excessItems> = {};
                  excessItems.forEach((item) => {
                    if (!grouped[item.bet_type]) grouped[item.bet_type] = [];
                    grouped[item.bet_type].push(item);
                    totalExcess += item.amount;
                  });
                  const sortedTypes = Object.keys(grouped).sort((a, b) => {
                    const idxA = betTypeOrder.indexOf(a);
                    const idxB = betTypeOrder.indexOf(b);
                    if (idxA === -1 && idxB === -1) return a.localeCompare(b);
                    if (idxA === -1) return 1;
                    if (idxB === -1) return -1;
                    return idxA - idxB;
                  });

                  for (const betType of sortedTypes) {
                    const items = grouped[betType];
                    const label = LABELS[betType] || betType;
                    const pdfItems = items.map((item) => {
                      if (betType === '4_set') {
                        const setPrice = activeRound.set_prices?.['4_top'] || 120;
                        const numSets = Math.round(item.amount / setPrice);
                        return { numbers: item.numbers, amountText: `${numSets} ชุด` };
                      } else {
                        return { numbers: item.numbers, amountText: item.amount.toLocaleString('th-TH') };
                      }
                    });
                    pdfCategories.push({ label, items: pdfItems });
                  }
                }

                try {
                  const pdfBytes = await generateReportPDF(
                    `รายการเลขเกินอั้น (${lotteryDisplayName})`,
                    roundDateStr ? `งวดวันที่: ${roundDateStr}` : '',
                    pdfCategories,
                    `รวมยอดเกิน: ฿${totalExcess.toLocaleString('th-TH')}`
                  );
                  const fileName = `excess_${activeRound.id}_${Date.now()}.pdf`;
                  const signedUrl = await uploadPDFToStorage(pdfBytes, fileName);
                  await sendLineReply(replyToken, `📄 ดาวน์โหลด PDF รายการเลขเกินอั้น (${lotteryDisplayName})\nงวดวันที่: ${roundDateStr}\n\n👉 กดที่นี่เพื่อดาวน์โหลด:\n${signedUrl}`);
                } catch (pdfErr) {
                  console.error("PDF generation/upload error:", pdfErr);
                  await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาดในการสร้างไฟล์ PDF: ${pdfErr.message}`);
                }
                continue;
              }

              let totalExcess = 0;
              // Group items by bet_type
              const betTypeOrder = ['run_top', 'run_bottom', 'pak_top', 'pak_bottom', '2_top', '2_front', '2_center', '2_run', '2_bottom', '3_top', '3_tod', '3_front', '3_back', '3_bottom', '4_set', '4_top', '4_tod', '4_float', '5_float', '6_top'];
              const grouped: Record<string, typeof excessItems> = {};
              excessItems.forEach((item) => {
                if (!grouped[item.bet_type]) grouped[item.bet_type] = [];
                grouped[item.bet_type].push(item);
                totalExcess += item.amount;
              });

              let summaryText = `รายการเลขเกินอั้น ${lotteryDisplayName}\nงวดวันที่: ${roundDateStr}\n`;
              if (excessItems.length > 0) {
                summaryText += `จำนวน: ${excessItems.length} รายการ\n`;
                summaryText += `รวมยอดเกิน: ฿${totalExcess.toLocaleString('th-TH')}\n`;
              }
              summaryText += `--------------------------\n`;

              if (excessItems.length === 0) {
                summaryText += `ไม่มียอดเกินอั้นค่ะ 🎉\n`;
              } else {
                const sortedTypes = Object.keys(grouped).sort((a, b) => {
                  const idxA = betTypeOrder.indexOf(a);
                  const idxB = betTypeOrder.indexOf(b);
                  if (idxA === -1 && idxB === -1) return a.localeCompare(b);
                  if (idxA === -1) return 1;
                  if (idxB === -1) return -1;
                  return idxA - idxB;
                });
                sortedTypes.forEach((betType, idx) => {
                  const items = grouped[betType];
                  const label = LABELS[betType] || betType;
                  summaryText += `[${label}]\n`;
                  items.forEach((item) => {
                    if (betType === '4_set') {
                      const setPrice = activeRound.set_prices?.['4_top'] || 120;
                      const numSets = Math.round(item.amount / setPrice);
                      summaryText += `${item.numbers}=${numSets} ชุด\n`;
                    } else {
                      summaryText += `${item.numbers}=${item.amount}\n`;
                    }
                  });
                  if (idx < sortedTypes.length - 1) {
                    summaryText += `---------------\n`;
                  }
                });
              }
              summaryText += `--------------------------`;

              await sendLineReply(replyToken, summaryText);
              continue;
            }

            const typeRanks: Record<string, number> = {
              'run_top': 100, 'run_bottom': 101, 'pak_top': 102, 'pak_bottom': 103,
              'front_top_1': 104, 'middle_top_1': 105, 'back_top_1': 106,
              'front_bottom_1': 107, 'back_bottom_1': 108,
              '2_top': 200, '2_bottom': 201, '2_front': 202, '2_center': 203, '2_run': 204, '2_spread': 205,
              '3_top': 300, '3_tod': 301, '3_front': 302, '3_back': 303, '3_bottom': 304,
              '4_set': 400, '4_tod': 401, '4_float': 402, '5_float': 403, '6_top': 404
            };

            // ─── COMMAND: /เลขรวม ───
            if (text.startsWith('/เลขรวม')) {
              if (!permissions.can_view_total && !permissions.can_view_stats) {
                await sendLineReply(replyToken, `❌ คุณไม่มีสิทธิ์เข้าถึงรายงานข้อมูลตัวเลข`);
                continue;
              }

              const isPdf = text.toLowerCase().split(/\s+/).includes('pdf');

              let sortByAmount: 'asc' | 'desc' | null = null;
              if (text.includes('น-ม')) {
                sortByAmount = 'asc';
              } else if (text.includes('ม-น')) {
                sortByAmount = 'desc';
              }

              const { data: activeRound } = await supabase
                .from('lottery_rounds')
                .select('id, round_date, close_time, lottery_type')
                .eq('dealer_id', dealerId)
                .eq('lottery_type', groupLink.lottery_type)
                .in('status', ['open', 'closed', 'announced'])
                .is('dealer_deleted_at', null)
        .is('audit_locked_at', null)
                .order('created_at', { ascending: false })
                .limit(1)
                .maybeSingle();

              if (!activeRound) {
                await sendLineReply(replyToken, `❌ ไม่มีงวดที่กำลังเปิดรับแทงสำหรับหวยประเภท ${groupLink.lottery_type.toUpperCase()}`);
                continue;
              }

              let submissions = [];
              let sumErr = null;
              try {
                submissions = await fetchAllSubmissions(activeRound.id);
              } catch (err) {
                sumErr = err;
              }

              if (sumErr) {
                await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาดในการดึงข้อมูลเลขรวม`);
                continue;
              }

              const soldMap = new Map<string, Map<string, number>>();
              let grandTotal = 0;
              (submissions || []).forEach((s: any) => {
                const amt = Number(s.amount || 0);
                if (amt <= 0) return;
                if (!soldMap.has(s.bet_type)) {
                  soldMap.set(s.bet_type, new Map<string, number>());
                }
                const typeMap = soldMap.get(s.bet_type)!;
                typeMap.set(s.numbers, (typeMap.get(s.numbers) || 0) + amt);
                grandTotal += amt;
              });

              const sortedTypes = Array.from(soldMap.keys()).sort((a, b) => {
                const rankA = typeRanks[a] !== undefined ? typeRanks[a] : 500;
                const rankB = typeRanks[b] !== undefined ? typeRanks[b] : 500;
                if (rankA !== rankB) return rankA - rankB;
                return a.localeCompare(b);
              });

              const LOTTERY_TYPE_NAMES: Record<string, string> = {
                lao: 'หวยลาว',
                thai: 'หวยไทย',
                hanoi: 'หวยฮานอย',
                stock: 'หวยหุ้น',
                yeekee: 'หวยยี่กี'
              };
              const typeNameInThai = LOTTERY_TYPE_NAMES[groupLink.lottery_type] || `หวย${groupLink.lottery_type.toUpperCase()}`;
              const roundDateStr = getRoundDisplayDate(activeRound, false);

              if (isPdf) {
                const pdfCategories: PDFCategory[] = [];
                for (const type of sortedTypes) {
                  const label = getThaiBetTypeLabel(type, groupLink.lottery_type);
                  const typeMap = soldMap.get(type)!;
                  const sortedNums = Array.from(typeMap.keys()).sort((a, b) => {
                    if (sortByAmount) {
                      const amtA = typeMap.get(a)!;
                      const amtB = typeMap.get(b)!;
                      if (amtA !== amtB) {
                        return sortByAmount === 'asc' ? amtA - amtB : amtB - amtA;
                      }
                    }
                    const numA = parseInt(a, 10);
                    const numB = parseInt(b, 10);
                    if (!isNaN(numA) && !isNaN(numB)) return numA - numB;
                    return a.localeCompare(b);
                  });

                  const items = sortedNums.map(num => {
                    const amt = typeMap.get(num)!;
                    return { numbers: num, amountText: amt.toLocaleString('th-TH') };
                  });
                  pdfCategories.push({ label, items });
                }

                try {
                  const pdfBytes = await generateReportPDF(
                    `รายงานเลขรวม (${typeNameInThai})`,
                    roundDateStr ? `งวดวันที่: ${roundDateStr}` : '',
                    pdfCategories,
                    `รวมยอดรวม: ฿${grandTotal.toLocaleString('th-TH')}`
                  );
                  const fileName = `total_${activeRound.id}_${Date.now()}.pdf`;
                  const signedUrl = await uploadPDFToStorage(pdfBytes, fileName);
                  await sendLineReply(replyToken, `📄 ดาวน์โหลด PDF รายงานเลขรวม (${typeNameInThai})\nงวดวันที่: ${roundDateStr}\n\n👉 กดที่นี่เพื่อดาวน์โหลด:\n${signedUrl}`);
                } catch (pdfErr) {
                  console.error("PDF generation/upload error:", pdfErr);
                  await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาดในการสร้างไฟล์ PDF: ${pdfErr.message}`);
                }
                continue;
              }

              let summaryText = `รายงานเลขรวม (${typeNameInThai})\n`;
              if (roundDateStr) {
                summaryText += `งวดวันที่: ${roundDateStr}\n`;
              }
              summaryText += `รวมยอดรวม: ฿${grandTotal.toLocaleString('th-TH')}\n`;
              summaryText += `--------------------------\n`;

              if (soldMap.size === 0) {
                summaryText += `ยังไม่มียอดขายเข้ามาค่ะ\n`;
              } else {
                const categories: string[] = [];
                for (const type of sortedTypes) {
                  const label = getThaiBetTypeLabel(type, groupLink.lottery_type);
                  const typeMap = soldMap.get(type)!;
                  const sortedNums = Array.from(typeMap.keys()).sort((a, b) => {
                    if (sortByAmount) {
                      const amtA = typeMap.get(a)!;
                      const amtB = typeMap.get(b)!;
                      if (amtA !== amtB) {
                        return sortByAmount === 'asc' ? amtA - amtB : amtB - amtA;
                      }
                    }
                    const numA = parseInt(a, 10);
                    const numB = parseInt(b, 10);
                    if (!isNaN(numA) && !isNaN(numB)) return numA - numB;
                    return a.localeCompare(b);
                  });

                  const betItemsStr = sortedNums.map(num => {
                    const amt = typeMap.get(num)!;
                    return `${num}=${amt}`;
                  }).join('\n');

                  categories.push(`${label}\n${betItemsStr}`);
                }
                summaryText += categories.join('\n----------------\n') + '\n';
              }
              summaryText += `--------------------------`;

              await sendLineReply(replyToken, splitTextByLimit(summaryText));
              continue;
            }

            // ─── COMMAND: /เลขตี หรือ /เลขตีออก ───
            if (text.startsWith('/เลขตี') || text.startsWith('/เลขตีออก')) {
              if (!permissions.can_view_total && !permissions.can_view_stats) {
                await sendLineReply(replyToken, `❌ คุณไม่มีสิทธิ์เข้าถึงรายงานข้อมูลตัวเลข`);
                continue;
              }

              const isPdf = text.toLowerCase().split(/\s+/).includes('pdf');

              let sortByAmount: 'asc' | 'desc' | null = null;
              if (text.includes('น-ม')) {
                sortByAmount = 'asc';
              } else if (text.includes('ม-น')) {
                sortByAmount = 'desc';
              }

              const { data: activeRound } = await supabase
                .from('lottery_rounds')
                .select('id, round_date, close_time, lottery_type, set_prices')
                .eq('dealer_id', dealerId)
                .eq('lottery_type', groupLink.lottery_type)
                .in('status', ['open', 'closed', 'announced'])
                .is('dealer_deleted_at', null)
        .is('audit_locked_at', null)
                .order('created_at', { ascending: false })
                .limit(1)
                .maybeSingle();

              if (!activeRound) {
                await sendLineReply(replyToken, `❌ ไม่มีงวดที่กำลังเปิดรับแทงสำหรับหวยประเภท ${groupLink.lottery_type.toUpperCase()}`);
                continue;
              }

              const { data: transfers, error: trErr } = await supabase
                .from('bet_transfers')
                .select('bet_type, numbers, amount, status')
                .eq('round_id', activeRound.id);

              if (trErr) {
                await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาดในการดึงข้อมูลเลขตีออก`);
                continue;
              }

              const activeTransfers = (transfers || []).filter((t: any) => t.status !== 'returned');

              const transferMap = new Map<string, Map<string, number>>();
              let grandTotal = 0;
              activeTransfers.forEach((t: any) => {
                const amt = Number(t.amount || 0);
                if (amt <= 0) return;
                if (!transferMap.has(t.bet_type)) {
                  transferMap.set(t.bet_type, new Map<string, number>());
                }
                const typeMap = transferMap.get(t.bet_type)!;
                typeMap.set(t.numbers, (typeMap.get(t.numbers) || 0) + amt);
                grandTotal += amt;
              });

              const sortedTypes = Array.from(transferMap.keys()).sort((a, b) => {
                const rankA = typeRanks[a] !== undefined ? typeRanks[a] : 500;
                const rankB = typeRanks[b] !== undefined ? typeRanks[b] : 500;
                if (rankA !== rankB) return rankA - rankB;
                return a.localeCompare(b);
              });

              const LOTTERY_TYPE_NAMES: Record<string, string> = {
                lao: 'หวยลาว',
                thai: 'หวยไทย',
                hanoi: 'หวยฮานอย',
                stock: 'หวยหุ้น',
                yeekee: 'หวยยี่กี'
              };
              const typeNameInThai = LOTTERY_TYPE_NAMES[groupLink.lottery_type] || `หวย${groupLink.lottery_type.toUpperCase()}`;
              const roundDateStr = getRoundDisplayDate(activeRound, false);

              if (isPdf) {
                const pdfCategories: PDFCategory[] = [];
                for (const type of sortedTypes) {
                  const label = getThaiBetTypeLabel(type, groupLink.lottery_type);
                  const typeMap = transferMap.get(type)!;
                  const sortedNums = Array.from(typeMap.keys()).sort((a, b) => {
                    if (sortByAmount) {
                      const amtA = typeMap.get(a)!;
                      const amtB = typeMap.get(b)!;
                      if (amtA !== amtB) {
                        return sortByAmount === 'asc' ? amtA - amtB : amtB - amtA;
                      }
                    }
                    const numA = parseInt(a, 10);
                    const numB = parseInt(b, 10);
                    if (!isNaN(numA) && !isNaN(numB)) return numA - numB;
                    return a.localeCompare(b);
                  });

                  const setPrice = activeRound?.set_prices?.['4_top'] || activeRound?.set_prices?.['4_set'] || 120;
                  const items = sortedNums.map(num => {
                    const amt = typeMap.get(num)!;
                    if (type === '4_set') {
                      const numSets = Math.max(1, Math.floor(amt / setPrice));
                      return { numbers: num, amountText: `${numSets} ชุด` };
                    }
                    return { numbers: num, amountText: amt.toLocaleString('th-TH') };
                  });
                  pdfCategories.push({ label, items });
                }

                try {
                  const pdfBytes = await generateReportPDF(
                    `ตีออก(ทั้งหมด): ${typeNameInThai}`,
                    roundDateStr ? `งวดวันที่: ${roundDateStr}` : '',
                    pdfCategories,
                    `รวมยอดตีออก: ฿${grandTotal.toLocaleString('th-TH')}`
                  );
                  const fileName = `transfers_${activeRound.id}_${Date.now()}.pdf`;
                  const signedUrl = await uploadPDFToStorage(pdfBytes, fileName);
                  await sendLineReply(replyToken, `📄 ดาวน์โหลด PDF ตีออก(ทั้งหมด): ${typeNameInThai}\nงวดวันที่: ${roundDateStr}\n\n👉 กดที่นี่เพื่อดาวน์โหลด:\n${signedUrl}`);
                } catch (pdfErr) {
                  console.error("PDF generation/upload error:", pdfErr);
                  await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาดในการสร้างไฟล์ PDF: ${pdfErr.message}`);
                }
                continue;
              }

              let summaryText = `ตีออก(ทั้งหมด): ${typeNameInThai}\n`;
              if (roundDateStr) {
                summaryText += `งวดวันที่: ${roundDateStr}\n`;
              }
              
              let totalItemsCount = 0;
              transferMap.forEach((typeMap) => {
                totalItemsCount += typeMap.size;
              });

              summaryText += `ทั้งหมด (${totalItemsCount} รายการ)\n`;
              summaryText += `รวมยอดตีออก: ฿${grandTotal.toLocaleString('th-TH')}\n`;
              summaryText += `--------------------------\n`;

              const setPrice = activeRound?.set_prices?.['4_top'] || activeRound?.set_prices?.['4_set'] || 120;

              if (transferMap.size === 0) {
                summaryText += `ยังไม่มีรายการตีออกในงวดนี้ค่ะ\n`;
              } else {
                const categories: string[] = [];
                for (const type of sortedTypes) {
                  const label = getThaiBetTypeLabel(type, groupLink.lottery_type);
                  const typeMap = transferMap.get(type)!;
                  const sortedNums = Array.from(typeMap.keys()).sort((a, b) => {
                    if (sortByAmount) {
                      const amtA = typeMap.get(a)!;
                      const amtB = typeMap.get(b)!;
                      if (amtA !== amtB) {
                        return sortByAmount === 'asc' ? amtA - amtB : amtB - amtA;
                      }
                    }
                    const numA = parseInt(a, 10);
                    const numB = parseInt(b, 10);
                    if (!isNaN(numA) && !isNaN(numB)) return numA - numB;
                    return a.localeCompare(b);
                  });

                  const betItemsStr = sortedNums.map(num => {
                    const amt = typeMap.get(num)!;
                    if (type === '4_set') {
                      const numSets = Math.max(1, Math.floor(amt / setPrice));
                      return `${num}= (${numSets} ชุด)`;
                    }
                    return `${num}=${amt}`;
                  }).join('\n');

                  categories.push(`${label}\n${betItemsStr}`);
                }
                summaryText += categories.join('\n----------------\n') + '\n';
              }
              summaryText += `--------------------------`;

              await sendLineReply(replyToken, splitTextByLimit(summaryText));
              continue;
            }

            // ─── COMMAND: /เลขเหลือ ───
            if (text.startsWith('/เลขเหลือ')) {
              if (!permissions.can_view_total && !permissions.can_view_stats) {
                await sendLineReply(replyToken, `❌ คุณไม่มีสิทธิ์เข้าถึงรายงานข้อมูลตัวเลข`);
                continue;
              }

              const isPdf = text.toLowerCase().split(/\s+/).includes('pdf');

              let sortByAmount: 'asc' | 'desc' | null = null;
              if (text.includes('น-ม')) {
                sortByAmount = 'asc';
              } else if (text.includes('ม-น')) {
                sortByAmount = 'desc';
              }

              const { data: activeRound } = await supabase
                .from('lottery_rounds')
                .select('id, round_date, close_time, lottery_type')
                .eq('dealer_id', dealerId)
                .eq('lottery_type', groupLink.lottery_type)
                .in('status', ['open', 'closed', 'announced'])
                .is('dealer_deleted_at', null)
        .is('audit_locked_at', null)
                .order('created_at', { ascending: false })
                .limit(1)
                .maybeSingle();

              if (!activeRound) {
                await sendLineReply(replyToken, `❌ ไม่มีงวดที่กำลังเปิดรับแทงสำหรับหวยประเภท ${groupLink.lottery_type.toUpperCase()}`);
                continue;
              }

              let submissions = [];
              let sumErr = null;
              try {
                submissions = await fetchAllSubmissions(activeRound.id);
              } catch (err) {
                sumErr = err;
              }

              const { data: transfers, error: trErr } = await supabase
                .from('bet_transfers')
                .select('bet_type, numbers, amount, status')
                .eq('round_id', activeRound.id);

              if (sumErr || trErr) {
                await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาดในการดึงข้อมูลตัวเลข`);
                continue;
              }

              const soldMap = new Map<string, Map<string, number>>();
              (submissions || []).forEach((s: any) => {
                const amt = Number(s.amount || 0);
                if (amt <= 0) return;
                if (!soldMap.has(s.bet_type)) {
                  soldMap.set(s.bet_type, new Map<string, number>());
                }
                const typeMap = soldMap.get(s.bet_type)!;
                typeMap.set(s.numbers, (typeMap.get(s.numbers) || 0) + amt);
              });

              const transferMap = new Map<string, Map<string, number>>();
              const activeTransfers = (transfers || []).filter((t: any) => t.status !== 'returned');
              activeTransfers.forEach((t: any) => {
                const amt = Number(t.amount || 0);
                if (amt <= 0) return;
                if (!transferMap.has(t.bet_type)) {
                  transferMap.set(t.bet_type, new Map<string, number>());
                }
                const typeMap = transferMap.get(t.bet_type)!;
                typeMap.set(t.numbers, (typeMap.get(t.numbers) || 0) + amt);
              });

              const remainingMap = new Map<string, Map<string, number>>();
              let grandRemainingTotal = 0;

              for (const [type, soldTypeMap] of soldMap.entries()) {
                const transferTypeMap = transferMap.get(type);
                for (const [num, soldAmt] of soldTypeMap.entries()) {
                  const trAmt = transferTypeMap?.get(num) || 0;
                  const remainingAmt = soldAmt - trAmt;
                  if (remainingAmt > 0) {
                     if (!remainingMap.has(type)) {
                       remainingMap.set(type, new Map<string, number>());
                     }
                     remainingMap.get(type)!.set(num, remainingAmt);
                     grandRemainingTotal += remainingAmt;
                  }
                }
              }

              const sortedTypes = Array.from(remainingMap.keys()).sort((a, b) => {
                const rankA = typeRanks[a] !== undefined ? typeRanks[a] : 500;
                const rankB = typeRanks[b] !== undefined ? typeRanks[b] : 500;
                if (rankA !== rankB) return rankA - rankB;
                return a.localeCompare(b);
              });

              const LOTTERY_TYPE_NAMES: Record<string, string> = {
                lao: 'หวยลาว',
                thai: 'หวยไทย',
                hanoi: 'หวยฮานอย',
                stock: 'หวยหุ้น',
                yeekee: 'หวยยี่กี'
              };
              const typeNameInThai = LOTTERY_TYPE_NAMES[groupLink.lottery_type] || `หวย${groupLink.lottery_type.toUpperCase()}`;
              const roundDateStr = getRoundDisplayDate(activeRound, false);

              if (isPdf) {
                const pdfCategories: PDFCategory[] = [];
                for (const type of sortedTypes) {
                  const label = getThaiBetTypeLabel(type, groupLink.lottery_type);
                  const typeMap = remainingMap.get(type)!;
                  const sortedNums = Array.from(typeMap.keys()).sort((a, b) => {
                    if (sortByAmount) {
                      const amtA = typeMap.get(a)!;
                      const amtB = typeMap.get(b)!;
                      if (amtA !== amtB) {
                        return sortByAmount === 'asc' ? amtA - amtB : amtB - amtA;
                      }
                    }
                    const numA = parseInt(a, 10);
                    const numB = parseInt(b, 10);
                    if (!isNaN(numA) && !isNaN(numB)) return numA - numB;
                    return a.localeCompare(b);
                  });

                  const items = sortedNums.map(num => {
                    const amt = typeMap.get(num)!;
                    return { numbers: num, amountText: amt.toLocaleString('th-TH') };
                  });
                  pdfCategories.push({ label, items });
                }

                try {
                  const pdfBytes = await generateReportPDF(
                    `รายงานเลขเหลือ (${typeNameInThai})`,
                    roundDateStr ? `งวดวันที่: ${roundDateStr}` : '',
                    pdfCategories,
                    `รวมยอดเหลือ: ฿${grandRemainingTotal.toLocaleString('th-TH')}`
                  );
                  const fileName = `remaining_${activeRound.id}_${Date.now()}.pdf`;
                  const signedUrl = await uploadPDFToStorage(pdfBytes, fileName);
                  await sendLineReply(replyToken, `📄 ดาวน์โหลด PDF รายงานเลขเหลือ (${typeNameInThai})\nงวดวันที่: ${roundDateStr}\n\n👉 กดที่นี่เพื่อดาวน์โหลด:\n${signedUrl}`);
                } catch (pdfErr) {
                  console.error("PDF generation/upload error:", pdfErr);
                  await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาดในการสร้างไฟล์ PDF: ${pdfErr.message}`);
                }
                continue;
              }

              let summaryText = `รายงานเลขเหลือ (${typeNameInThai})\n`;
              if (roundDateStr) {
                summaryText += `งวดวันที่: ${roundDateStr}\n`;
              }
              summaryText += `รวมยอดเหลือ: ฿${grandRemainingTotal.toLocaleString('th-TH')}\n`;
              summaryText += `--------------------------\n`;

              if (remainingMap.size === 0) {
                summaryText += `ไม่มีเลขคงเหลือในงวดนี้ค่ะ\n`;
              } else {
                const categories: string[] = [];
                for (const type of sortedTypes) {
                  const label = getThaiBetTypeLabel(type, groupLink.lottery_type);
                  const typeMap = remainingMap.get(type)!;
                  const sortedNums = Array.from(typeMap.keys()).sort((a, b) => {
                    if (sortByAmount) {
                      const amtA = typeMap.get(a)!;
                      const amtB = typeMap.get(b)!;
                      if (amtA !== amtB) {
                        return sortByAmount === 'asc' ? amtA - amtB : amtB - amtA;
                      }
                    }
                    const numA = parseInt(a, 10);
                    const numB = parseInt(b, 10);
                    if (!isNaN(numA) && !isNaN(numB)) return numA - numB;
                    return a.localeCompare(b);
                  });

                  const betItemsStr = sortedNums.map(num => {
                    const amt = typeMap.get(num)!;
                    return `${num}=${amt}`;
                  }).join('\n');

                  categories.push(`${label}\n${betItemsStr}`);
                }
                summaryText += categories.join('\n----------------\n') + '\n';
              }
              summaryText += `--------------------------`;

              await sendLineReply(replyToken, splitTextByLimit(summaryText));
              continue;
            }

            // ─── COMMAND: /ตีออกเฉพาะ, /ตีออกเฉพาะเลข, /ตีออกแปลง, /ตีออกแปลงเลข ───
            const isLayoffSpecific = text.startsWith('/ตีออกเฉพาะ') || text.startsWith('/ตีออกเฉพาะเลข');
            const isLayoffConverted = text.startsWith('/ตีออกแปลง') || text.startsWith('/ตีออกแปลงเลข');

            if (isLayoffSpecific || isLayoffConverted) {
              if (!permissions.can_transfer) {
                await sendLineReply(replyToken, `❌ คุณไม่มีสิทธิ์ในการสั่งตีออกตัวเลข`);
                continue;
              }

              const { data: activeRound } = await supabase
                .from('lottery_rounds')
                .select('id, round_date, close_time, set_prices, lottery_type, lottery_name')
                .eq('dealer_id', dealerId)
                .eq('lottery_type', groupLink.lottery_type)
                .in('status', ['open', 'closed', 'announced'])
                .is('dealer_deleted_at', null)
        .is('audit_locked_at', null)
                .order('created_at', { ascending: false })
                .limit(1)
                .maybeSingle();

              if (!activeRound) {
                await sendLineReply(replyToken, `❌ ไม่มีงวดที่กำลังเปิดรับแทงสำหรับหวยประเภท ${groupLink.lottery_type.toUpperCase()}`);
                continue;
              }

              let rawBody = '';
              if (text.startsWith('/ตีออกแปลงเลข')) {
                rawBody = text.substring('/ตีออกแปลงเลข'.length).trim();
              } else if (text.startsWith('/ตีออกแปลง')) {
                rawBody = text.substring('/ตีออกแปลง'.length).trim();
              } else if (text.startsWith('/ตีออกเฉพาะเลข')) {
                rawBody = text.substring('/ตีออกเฉพาะเลข'.length).trim();
              } else {
                rawBody = text.substring('/ตีออกเฉพาะ'.length).trim();
              }

              const cmdPrefix = isLayoffConverted ? '/ตีออกแปลง' : '/ตีออกเฉพาะ';
              if (!rawBody) {
                await sendLineReply(replyToken, `❌ กรุณาระบุเลขและเงื่อนไขการ${isLayoffConverted ? 'ตีออกแปลง' : 'ตีออกเฉพาะ'} เช่น\n${cmdPrefix}\n12,31,95 100 บลก`);
                continue;
              }

              let isConfirmed = false;
              let body = rawBody;
              const confirmSuffixMatch = rawBody.match(/\s+(ตกลง|ยืนยัน|y|yes)$/i);
              if (confirmSuffixMatch) {
                isConfirmed = true;
                body = rawBody.substring(0, confirmSuffixMatch.index).trim();
              }

              const lines = body.split('\n').map(l => l.trim()).filter(Boolean);
              const parsedLines: ParsedLayoffLine[] = [];
              for (const line of lines) {
                const parsed = parseSpecificLayoffLine(line, activeRound.lottery_type);
                if (parsed) {
                  parsedLines.push(parsed);
                }
              }

              if (parsedLines.length === 0) {
                await sendLineReply(replyToken, `❌ ไม่พบข้อมูลเลขที่ถูกต้องในคำสั่ง ให้ระบุตัวเลข เช่น 1,2,3 100/200`);
                continue;
              }

              const { data: submissions, error: subErr } = await fetchAllRows((from, to) =>
                supabase
                  .from('submissions')
                  .select('bet_type, numbers, amount')
                  .eq('round_id', activeRound.id)
                  .eq('is_deleted', false)
                  .range(from, to)
              );

              if (subErr) {
                console.error(`Error fetching submissions for ${cmdPrefix}:`, subErr);
                await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาดในการดึงข้อมูลโพยแทง: ${subErr.message}`);
                continue;
              }

              const betTotals: Record<string, number> = {};
              (submissions || []).forEach((s: any) => {
                let keyNum = s.numbers;
                if (s.bet_type === '3_tod' || s.bet_type === '4_tod') {
                  keyNum = keyNum.split('').sort().join('');
                }
                const key = `${s.bet_type}|${keyNum}`;
                betTotals[key] = (betTotals[key] || 0) + Number(s.amount || 0);
              });

              const { data: existingTransfers } = await supabase
                .from('bet_transfers')
                .select('bet_type, numbers, amount')
                .eq('round_id', activeRound.id);

              const alreadyTransferredMap: Record<string, number> = {};
              (existingTransfers || []).forEach((t: any) => {
                let tNum = t.numbers;
                if (t.bet_type === '3_tod' || t.bet_type === '4_tod') {
                  tNum = tNum.split('').sort().join('');
                }
                const key = `${t.bet_type}|${tNum}`;
                alreadyTransferredMap[key] = (alreadyTransferredMap[key] || 0) + Number(t.amount || 0);
              });

              const { data: numberLimits } = await supabase
                .from('number_limits')
                .select('*')
                .eq('round_id', activeRound.id)
                .eq('is_active', true);

              const { data: dealerLimits } = await supabase
                .from('dealer_type_limits')
                .select('*')
                .eq('dealer_id', dealerId)
                .eq('lottery_type', activeRound.lottery_type);

              const typeLimitsMap: Record<string, number> = {};
              (dealerLimits || []).forEach((dl: any) => {
                typeLimitsMap[dl.bet_type] = Number(dl.max_amount);
              });

              const excessItems: ExcessItem[] = [];
              const processedKeys = new Set<string>();

              for (const pl of parsedLines) {
                const targetNumbers = new Set<string>();
                for (const num of pl.numbers) {
                  targetNumbers.add(num);
                  if (pl.includeReversed && num.length >= 2) {
                    const perms = getPermutations(num);
                    perms.forEach((p: string) => targetNumbers.add(p));
                  }
                }

                for (const num of targetNumbers) {
                  for (const betType of pl.betTypes) {
                    let lookupNum = num;
                    if (betType === '3_tod' || betType === '4_tod') {
                      lookupNum = lookupNum.split('').sort().join('');
                    }
                    const key = `${betType}|${lookupNum}`;
                    if (processedKeys.has(key)) continue;
                    processedKeys.add(key);

                    const totalAmt = betTotals[key] || 0;
                    const alreadyTransferred = alreadyTransferredMap[key] || 0;

                    let limit = 0;
                    if (pl.overrideLimit !== null && pl.overrideLimit !== undefined) {
                      limit = pl.overrideLimit;
                    } else {
                      const nl = (numberLimits || []).find((nlItem: any) => {
                        const nlBetType = nlItem.bet_type === '4_set' ? '4_top' : nlItem.bet_type;
                        if (nlBetType === betType && nlItem.numbers === lookupNum) return true;
                        if (nlItem.include_reversed && nlBetType === betType && nlItem.reversed_numbers?.includes(lookupNum)) return true;
                        return false;
                      });
                      const isRateDef = isRateLimitDefault(nl);
                      const numLimit = (nl !== undefined && !isRateDef) ? Number(nl.max_amount) : undefined;
                      const typeLimit = typeLimitsMap[betType];
                      limit = numLimit !== undefined ? numLimit : (typeLimit !== undefined ? typeLimit : 999999999);
                    }

                    const netExcess = totalAmt - limit - alreadyTransferred;

                    if (netExcess > 0) {
                      let layoffAmt = netExcess;
                      if (pl.maxChunk !== null && pl.maxChunk !== undefined && netExcess > pl.maxChunk) {
                        layoffAmt = pl.maxChunk;
                      }
                      excessItems.push({
                        bet_type: betType,
                        numbers: lookupNum,
                        amount: layoffAmt
                      });
                    }
                  }
                }
              }

              let itemsToLayoff: ExcessItem[] = excessItems;
              if (isLayoffConverted) {
                itemsToLayoff = convertAndMergeTodItems(excessItems, activeRound.lottery_type);
              }

              if (itemsToLayoff.length === 0) {
                await sendLineReply(replyToken, `ℹ️ เลขที่ระบุไม่มีสัดส่วนที่เกินจากเกณฑ์ ไม่จำเป็นต้องตีออกค่ะ 🎉`);
                continue;
              }

              if (!isConfirmed) {
                const totalAmount = itemsToLayoff.reduce((sum, item) => sum + item.amount, 0);
                const lotteryName = activeRound.lottery_name || activeRound.lottery_type.toUpperCase();
                const roundDateStr = getRoundDisplayDate(activeRound, false);

                let previewText = isLayoffConverted ? `⚡ ยืนยันการตีออกแปลงเลข\n` : `⚡ ยืนยันการตีออกเฉพาะเลข\n`;
                previewText += `ประเภทหวย: ${lotteryName}\n`;
                if (roundDateStr) previewText += `งวดวันที่: ${roundDateStr}\n`;
                previewText += `จำนวน: ${itemsToLayoff.length} รายการ\n`;
                previewText += `💰 ยอดรวมตีออก: ฿${totalAmount.toLocaleString('th-TH')}\n`;
                previewText += `--------------------------\n`;

                const itemLines = itemsToLayoff.map(item => {
                  const label = getThaiBetTypeLabel(item.bet_type, activeRound.lottery_type);
                  return `• ${item.numbers} (${label}) = ฿${item.amount.toLocaleString('th-TH')}`;
                });
                previewText += itemLines.join('\n');
                previewText += `\n--------------------------\n`;
                previewText += `👉 กดปุ่ม "ตกลง" ด้านล่างเพื่อยืนยัน หรือกด "ยกเลิก" เพื่อยกเลิกรายการค่ะ`;

                const confirmCmdText = `${cmdPrefix}\n${body} ตกลง`;

                await sendLineReply(replyToken, {
                  type: "text",
                  text: previewText,
                  quickReply: {
                    items: [
                      {
                        type: "action",
                        action: {
                          type: "message",
                          label: "ตกลง",
                          text: confirmCmdText
                        }
                      },
                      {
                        type: "action",
                        action: {
                          type: "message",
                          label: "ยกเลิก",
                          text: "ยกเลิก"
                        }
                      }
                    ]
                  }
                });
                continue;
              }

              const result = await performLayoff(dealerId, activeRound.id, activeRound.lottery_type, itemsToLayoff);
              if (result.success) {
                await sendLineReply(replyToken, result.text || `✅ ตีออก${isLayoffConverted ? 'แปลง' : 'เฉพาะ'}เลขสำเร็จเรียบร้อยแล้วค่ะ`);
              } else {
                await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาดในการตีออก:\n${result.message}`);
              }
              continue;
            }

            // ─── COMMAND: /ตีออก ───
            if ((text.startsWith('/ตีออก') && !text.startsWith('/ตีออกเกิน')) || text.startsWith('/transfer')) {
              if (!permissions.can_transfer) {
                await sendLineReply(replyToken, `❌ คุณไม่มีสิทธิ์ในการสั่งตีออกตัวเลข`);
                continue;
              }

              const { data: activeRound } = await supabase
                .from('lottery_rounds')
                .select('id, round_date, close_time, set_prices, lottery_type')
                .eq('dealer_id', dealerId)
                .eq('lottery_type', groupLink.lottery_type)
                .in('status', ['open', 'closed', 'announced'])
                .is('dealer_deleted_at', null)
        .is('audit_locked_at', null)
                .order('created_at', { ascending: false })
                .limit(1)
                .maybeSingle();

              if (!activeRound) {
                await sendLineReply(replyToken, `❌ ไม่มีงวดที่กำลังเปิดรับแทงสำหรับหวยประเภท ${groupLink.lottery_type.toUpperCase()}`);
                continue;
              }

              let commandArg = '';
              if (text.startsWith('/transfer')) {
                commandArg = text.substring('/transfer'.length).trim();
              } else if (text.startsWith('/ตีออก')) {
                commandArg = text.substring('/ตีออก'.length).trim();
              }

              const commandArgLower = commandArg.toLowerCase();

              const customMatch = commandArgLower.match(/^(สูตร|formula|ai)\s+(\d+)(?:\s+(ยืนยัน|y|yes))?$/i);
              if (customMatch) {
                const mode = customMatch[1].toLowerCase();
                const budgetNum = parseInt(customMatch[2], 10);
                const isConfirm = !!customMatch[3];

                const DISPLAY_LABELS: Record<string, string> = {
                  'run_top': 'ลอยบน',
                  'run_bottom': 'ลอยล่าง',
                  'front_top_1': 'ปักหน้าบน',
                  'middle_top_1': 'ปักกลางบน',
                  'back_top_1': 'ปักหลังบน',
                  'front_bottom_1': 'ปักหน้าล่าง',
                  'back_bottom_1': 'ปักหลังล่าง',
                  'pak_top': 'ปักบน',
                  'pak_bottom': 'ปักล่าง',
                  '2_top': '2 ตัวบน',
                  '2_bottom': '2 ตัวล่าง',
                  '2_front': '2 ตัวหน้า',
                  '2_center': '2 ตัวถ่าง',
                  '2_spread': '2 ตัวถ่าง',
                  '2_run': '2 ตัวลอย',
                  '3_top': groupLink.lottery_type === 'lao' || groupLink.lottery_type === 'hanoi' ? '3 ตัวตรง' : '3 ตัวบน',
                  '3_straight': groupLink.lottery_type === 'lao' || groupLink.lottery_type === 'hanoi' ? '3 ตัวตรง' : '3 ตัวบน',
                  '3_tod': '3 ตัวโต๊ด',
                  '3_tod_single': '3 ตัวโต๊ด',
                  '3_front': '3 ตัวหน้า',
                  '3_back': '3 ตัวหลัง',
                  '3_bottom': '3 ตัวล่าง',
                  '4_set': '4 ตัวชุด', '4_a1': '4 ตัว A1', '4_b1': '4 ตัว B1', '4_c1': '4 ตัว C1', '4_small': '4 ตัวเล็ก (ล)', '4_big': '4 ตัวใหญ่ (ญ)',
                  '4_tod': '4 ตัวโต๊ด',
                  '4_float': '4 ตัวลอยแพ',
                  '5_float': '5 ตัวลอยแพ',
                  '6_top': '6 ตัวบน'
                };

                const displayOrder = [
                  'run_top', 'run_bottom',
                  'front_top_1', 'middle_top_1', 'back_top_1',
                  'front_bottom_1', 'back_bottom_1',
                  'pak_top', 'pak_bottom',
                  '2_top', '2_bottom', '2_front', '2_center', '2_spread', '2_run',
                  '3_top', '3_straight', '3_tod', '3_tod_single', '3_front', '3_back', '3_bottom',
                  '4_set', '4_tod', '4_float', '5_float', '6_top'
                ];

                const formatRecommendations = (recs: any[]): string => {
                  const grouped: Record<string, any[]> = {};
                  recs.forEach(rec => {
                    const typeKey = rec.bet_type;
                    if (!grouped[typeKey]) grouped[typeKey] = [];
                    grouped[typeKey].push(rec);
                  });

                  const sortedTypes = Object.keys(grouped).sort((a, b) => {
                    const idxA = displayOrder.indexOf(a);
                    const idxB = displayOrder.indexOf(b);
                    if (idxA === -1 && idxB === -1) return a.localeCompare(b);
                    if (idxA === -1) return 1;
                    if (idxB === -1) return -1;
                    return idxA - idxB;
                  });

                  const typeNames: Record<string, string> = {
                    thai: 'หวยไทย',
                    lao: 'หวยลาว',
                    hanoi: 'หวยฮานอย',
                    stock: 'หวยหุ้น',
                    yeekee: 'หวยยี่กี',
                    other: 'อื่นๆ'
                  };
                  const currentType = groupLink.lottery_type || 'thai';
                  const lotteryDisplayName = activeRound.lottery_name || typeNames[currentType] || currentType.toUpperCase();
                  const roundDateStr = getRoundDisplayDate(activeRound, false);
                  const totalTransfer = recs.reduce((sum, rec) => sum + rec.transfer_amount, 0);

                  let blockText = `⚡ รายการเลขตีออก\n`;
                  blockText += `หวย: ${lotteryDisplayName}\n`;
                  blockText += `งวด: ${roundDateStr}\n`;
                  blockText += `ตีออกรวม: ฿${totalTransfer.toLocaleString('th-TH')}\n`;
                  blockText += `--------------------------\n`;

                  const categoriesText: string[] = [];
                  sortedTypes.forEach(betType => {
                    const items = grouped[betType];
                    const label = DISPLAY_LABELS[betType] || betType;
                    let categoryBlock = `[${label}]\n`;
                    items.forEach(item => {
                      categoryBlock += `${item.numbers}=${item.transfer_amount}\n`;
                    });
                    categoriesText.push(categoryBlock.trim());
                  });

                  blockText += categoriesText.join('\n----------\n');

                  return blockText;
                };

                if (mode === 'สูตร' || mode === 'formula') {
                  // Fetch submissions
                  const { data: submissions, error: subErr } = await fetchAllRows(
                    (from, to) => supabase
                      .from('submissions')
                      .select('id, bet_type, numbers, amount, user_id')
                      .eq('round_id', activeRound.id)
                      .eq('is_deleted', false)
                      .range(from, to)
                  );

                  if (subErr || !submissions) {
                    await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาดในการดึงข้อมูลรายการแทง`);
                    continue;
                  }

                  // Fetch transfers
                  const { data: transfers, error: trErr } = await fetchAllRows(
                    (from, to) => supabase
                      .from('bet_transfers')
                      .select('bet_type, numbers, amount')
                      .eq('round_id', activeRound.id)
                      .range(from, to)
                  );

                  if (trErr || !transfers) {
                    await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาดในการดึงข้อมูลรายการตีออก`);
                    continue;
                  }

                  // Fetch user settings mapping
                  const uniqueUserIds = [...new Set(submissions.map((s: any) => s.user_id))];
                  const userSettingsMap: Record<string, any> = {};
                  if (uniqueUserIds.length > 0) {
                    const { data: allUserSettings } = await supabase
                      .from('user_settings')
                      .select('user_id, lottery_settings')
                      .eq('dealer_id', dealerId)
                      .in('user_id', uniqueUserIds);

                    for (const us of (allUserSettings || [])) {
                      userSettingsMap[us.user_id] = us.lottery_settings;
                    }
                  }

                  const setPrice = activeRound.set_prices?.['4_top'] || 120;
                  const betItems = buildBetItems(submissions, transfers, userSettingsMap, groupLink.lottery_type, setPrice);
                  const scenarios = calculateScenarios(betItems, groupLink.lottery_type, setPrice);
                  const recommendations = greedyRecommendations(scenarios, betItems, budgetNum, setPrice, groupLink.lottery_type);

                  if (recommendations.length === 0) {
                    await sendLineReply(replyToken, `ℹ️ ทุกตัวเลขอยู่ในวงเงินสู้แล้ว ไม่จำเป็นต้องตีออกค่ะ 🎉`);
                    continue;
                  }

                  if (isConfirm) {
                    const excessItems = recommendations.map(rec => ({
                      bet_type: rec.bet_type,
                      numbers: rec.numbers,
                      amount: rec.transfer_amount
                    }));

                    const result = await performLayoff(dealerId, activeRound.id, groupLink.lottery_type, excessItems);
                    if (result.success) {
                      const defaultUpstream = result.targetDealerName || 'เจ้ามือหลัก';
                      await sendLineReply(replyToken, `ส่งออกไปที่: ${defaultUpstream} สำเร็จแล้ว`);
                    } else {
                      await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาด: ${result.message}`);
                    }
                  } else {
                    const summaryText = formatRecommendations(recommendations);

                    await sendLineReply(replyToken, {
                      type: "text",
                      text: summaryText,
                      quickReply: {
                        items: [
                          {
                            type: "action",
                            action: {
                              type: "message",
                              label: "ยืนยันตีออก",
                              text: `/ตีออก สูตร ${budgetNum} ยืนยัน`
                            }
                          },
                          {
                            type: "action",
                            action: {
                              type: "message",
                              label: "ยกเลิกตีออก",
                              text: "ยกเลิกตีออก"
                            }
                          }
                        ]
                      }
                    });
                  }
                  continue;
                } else if (mode === 'ai') {
                  try {
                    // Call Edge function for AI analysis
                    const response = await fetch(`${SUPABASE_URL}/functions/v1/ai-analyze-transfers`, {
                      method: 'POST',
                      headers: {
                        'Content-Type': 'application/json',
                        'Authorization': `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
                        'apikey': SUPABASE_SERVICE_ROLE_KEY
                      },
                      body: JSON.stringify({
                        round_id: activeRound.id,
                        budget: budgetNum,
                        dealer_id: dealerId,
                        lottery_type: activeRound.lottery_type,
                        currency_symbol: '฿'
                      })
                    });

                    if (!response.ok) {
                      const errText = await response.text();
                      await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาดจากบริการ AI: ${response.status} - ${errText}`);
                      continue;
                    }

                    const data = await response.json();
                    if (!data?.success) {
                      await sendLineReply(replyToken, `❌ บริการ AI ไม่สามารถวิเคราะห์ได้: ${data?.message || 'unknown'}`);
                      continue;
                    }

                    const recs = data.data?.recommendations || [];
                    if (recs.length === 0) {
                      await sendLineReply(replyToken, `ℹ️ AI วิเคราะห์แล้วว่า ทุกตัวเลขอยู่ในวงเงินสู้แล้ว ไม่จำเป็นต้องตีออกค่ะ 🎉`);
                      continue;
                    }

                    if (isConfirm) {
                      const excessItems = recs.map((rec: any) => ({
                        bet_type: rec.bet_type,
                        numbers: rec.numbers,
                        amount: rec.transfer_amount
                      }));

                      const result = await performLayoff(dealerId, activeRound.id, groupLink.lottery_type, excessItems);
                      if (result.success) {
                        const defaultUpstream = result.targetDealerName || 'เจ้ามือหลัก';
                        await sendLineReply(replyToken, `ส่งออกไปที่: ${defaultUpstream} สำเร็จแล้ว`);
                      } else {
                        await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาด: ${result.message}`);
                      }
                    } else {
                      const summaryText = formatRecommendations(recs);

                      await sendLineReply(replyToken, {
                        type: "text",
                        text: summaryText,
                        quickReply: {
                          items: [
                            {
                              type: "action",
                              action: {
                                type: "message",
                                label: "ยืนยันตีออก",
                                text: `/ตีออก ai ${budgetNum} ยืนยัน`
                              }
                            },
                            {
                              type: "action",
                              action: {
                                type: "message",
                                label: "ยกเลิกตีออก",
                                text: "ยกเลิกตีออก"
                              }
                            }
                          ]
                        }
                      });
                    }
                  } catch (err: any) {
                    await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาดทางเทคนิคในการเชื่อมต่อ AI: ${err.message}`);
                  }
                  continue;
                }
              }

              if (commandArgLower === '') {
                // Fetch all transfers
                const { data: transfers, error: trErr } = await supabase
                  .from('bet_transfers')
                  .select('*')
                  .eq('round_id', activeRound.id);

                if (trErr || !transfers) {
                  await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาดในการดึงข้อมูลรายการตีออก`);
                  continue;
                }

                const activeTransfers = transfers.filter((t: any) => t.status !== 'returned');

                if (activeTransfers.length === 0) {
                  await sendLineReply(replyToken, `ℹ️ ยังไม่มีรายการตีออกในงวดนี้ค่ะ`);
                  continue;
                }

                // Retrieve settings to compute commissions
                const linkedTransfers = activeTransfers.filter((t: any) => t.is_linked);
                const uniqueUpstreamDealerIds = [...new Set(linkedTransfers.map((t: any) => t.upstream_dealer_id).filter(Boolean))];
                const userSettingsMap: Record<string, any> = {};
                if (uniqueUpstreamDealerIds.length > 0) {
                  const { data: settings } = await supabase
                    .from('user_settings')
                    .select('*')
                    .eq('user_id', dealerId)
                    .in('dealer_id', uniqueUpstreamDealerIds);

                  (settings || []).forEach((s: any) => {
                    userSettingsMap[s.dealer_id] = s;
                  });
                }

                const externalTransfers = activeTransfers.filter((t: any) => !t.is_linked);
                const uniqueExternalDealerNames = [...new Set(externalTransfers.map((t: any) => t.target_dealer_name).filter(Boolean))];
                const connMap: Record<string, any> = {};
                if (uniqueExternalDealerNames.length > 0) {
                  const { data: connData } = await supabase
                    .from('dealer_upstream_connections')
                    .select('upstream_name, lottery_settings')
                    .eq('dealer_id', dealerId)
                    .in('upstream_name', uniqueExternalDealerNames);

                  (connData || []).forEach((c: any) => {
                    connMap[c.upstream_name] = c;
                  });
                }

                const lotteryKey = activeRound.lottery_type === 'thai' ? 'thai' : activeRound.lottery_type === 'lao' ? 'lao' : activeRound.lottery_type === 'hanoi' ? 'hanoi' : 'thai';

                // Replicate commission calculation mapping helpers
                const getBetSettingsKey = (betType: string, lKey: string): string => {
                  if (lKey === 'lao' || lKey === 'hanoi') {
                    const LAO_MAP: Record<string, string> = { '3_top': '3_straight', '3_tod': '3_tod_single' };
                    return LAO_MAP[betType] || betType;
                  }
                  return betType;
                };

                const DEFAULT_COMMISSIONS: Record<string, number> = {
                  '3_top': 30, '3_tod': 30, '2_top': 28, '2_bottom': 28,
                  '3_front': 30, '3_back': 30, 'run_top': 12, 'run_bottom': 12
                };
                const DEFAULT_4_SET_SETTINGS = { commission: 25 };

                // Compute commission for each active transfer
                activeTransfers.forEach((t: any) => {
                  const amt = Number(t.amount || 0);
                  let comm = 0;
                  let betSettings: any = null;

                  const settingsKey = getBetSettingsKey(t.bet_type, lotteryKey);
                  if (t.is_linked && t.upstream_dealer_id) {
                    const s = userSettingsMap[t.upstream_dealer_id];
                    betSettings = s?.lottery_settings?.[lotteryKey]?.[settingsKey];
                  } else if (!t.is_linked && t.target_dealer_name) {
                    const c = connMap[t.target_dealer_name];
                    betSettings = c?.lottery_settings?.[lotteryKey]?.[settingsKey];
                  }

                  if (t.bet_type === '4_set' || t.bet_type === '4_top') {
                    const setPrice = betSettings?.setPrice || activeRound?.set_prices?.['4_top'] || 120;
                    const numSets = Math.floor(amt / setPrice);
                    const commRate = betSettings?.commission !== undefined ? betSettings.commission : (DEFAULT_4_SET_SETTINGS.commission || 25);
                    comm = numSets * commRate;
                  } else {
                    let defaultComm = DEFAULT_COMMISSIONS[t.bet_type] || 15;
                    if (lotteryKey === 'lao' || lotteryKey === 'hanoi') {
                      const LAO_DEFAULTS: Record<string, number> = {
                        'run_top': 10, 'run_bottom': 10,
                        'pak_top': 20, 'pak_bottom': 20,
                        '2_top': 20, '2_bottom': 20, '2_front': 20, '2_center': 20, '2_spread': 20, '2_run': 20,
                        '3_top': 20, '3_tod': 20, '3_bottom': 20,
                        '4_float': 20, '5_float': 20
                      };
                      defaultComm = LAO_DEFAULTS[t.bet_type] !== undefined ? LAO_DEFAULTS[t.bet_type] : 20;
                    }
                    const commissionRate = betSettings?.commission !== undefined 
                      ? betSettings.commission 
                      : defaultComm;
                    comm = amt * (commissionRate / 100);
                  }
                  t.computedCommission = comm;
                });

                // Group active transfers by transfer_batch_id
                const batchesMap: Record<string, {
                  batchId: string;
                  createdAt: string;
                  targetDealer: string;
                  transfers: any[];
                  totalAmount: number;
                  totalCommission: number;
                }> = {};

                activeTransfers.forEach((t: any) => {
                  const batchId = t.transfer_batch_id || `single_${t.id}`;
                  if (!batchesMap[batchId]) {
                    batchesMap[batchId] = {
                      batchId,
                      createdAt: t.created_at || new Date().toISOString(),
                      targetDealer: t.target_dealer_name || 'ไม่ระบุชื่อ',
                      transfers: [],
                      totalAmount: 0,
                      totalCommission: 0
                    };
                  }
                  batchesMap[batchId].transfers.push(t);
                  batchesMap[batchId].totalAmount += Number(t.amount || 0);
                  batchesMap[batchId].totalCommission += Number(t.computedCommission || 0);
                });

                // Sort batches by createdAt descending (newest first)
                const sortedBatches = Object.values(batchesMap).sort((a, b) => 
                  new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
                );

                let replyText = `📋 รายการตีออกแล้วทั้งหมดในงวดนี้\n`;
                replyText += `หวยประเภท: ${activeRound.lottery_type.toUpperCase()} (${activeRound.round_date})\n`;
                replyText += `จำนวนตีออก: ${sortedBatches.length} ครั้ง\n`;
                replyText += `--------------------------\n`;

                let grandTotalAmt = 0;
                let grandTotalComm = 0;

                sortedBatches.forEach((batch, index) => {
                  const dateObj = new Date(batch.createdAt);
                  const timeStr = dateObj.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' }) + ' น.';
                  const numStr = (sortedBatches.length - index).toString();
                  
                  replyText += `ครั้งที่ ${numStr} (${timeStr})\n`;
                  replyText += `- ส่งให้: ${batch.targetDealer}\n`;
                  replyText += `- ยอดส่ง: ฿${Math.round(batch.totalAmount).toLocaleString('th-TH')}\n`;
                  replyText += `- ค่าคอม: ฿${Math.round(batch.totalCommission).toLocaleString('th-TH')}\n`;
                  replyText += `- ยอดสุทธิ: ฿${Math.round(batch.totalAmount - batch.totalCommission).toLocaleString('th-TH')}\n`;
                  replyText += `--------------------------\n`;

                  grandTotalAmt += batch.totalAmount;
                  grandTotalComm += batch.totalCommission;
                });

                replyText += `💰 ยอดส่งรวมทั้งหมด: ฿${Math.round(grandTotalAmt).toLocaleString('th-TH')}\n`;
                replyText += `💸 ค่าคอมรวมทั้งหมด: ฿${Math.round(grandTotalComm).toLocaleString('th-TH')}\n`;
                replyText += `💵 ยอดสุทธิรวมทั้งหมด: ฿${Math.round(grandTotalAmt - grandTotalComm).toLocaleString('th-TH')}`;

                await sendLineReply(replyToken, replyText);
                continue;
              } else if (commandArgLower === 'เกิน' || commandArgLower === 'excess') {
                const excessItems = await calculateRoundExcess(activeRound.id);
                if (excessItems.length === 0) {
                  await sendLineReply(replyToken, `ℹ️ ไม่มียอดเกินลิมิตให้ออกในงวดนี้ค่ะ`);
                  continue;
                }

                const LABELS: Record<string, string> = {
                  '2_top': '2 ตัวบน',
                  '2_bottom': '2 ตัวล่าง',
                  '2_run': '2 ตัวลอย',
                  '3_top': groupLink.lottery_type === 'lao' || groupLink.lottery_type === 'hanoi' ? '3 ตัวตรง' : '3 ตัวบน',
                  '3_tod': '3 ตัวโต๊ด',
                  '3_front': '3 ตัวหน้า',
                  '3_back': '3 ตัวหลัง',
                  '4_tod': '4 ตัวโต๊ด',
                  '4_set': '4 ตัวชุด', '4_a1': '4 ตัว A1', '4_b1': '4 ตัว B1', '4_c1': '4 ตัว C1', '4_small': '4 ตัวเล็ก (ล)', '4_big': '4 ตัวใหญ่ (ญ)',
                  '6_top': '6 ตัวบน',
                  '4_float': '4 ตัวลอยแพ',
                  '5_float': '5 ตัวลอยแพ',
                  'run_top': 'ลอยบน',
                  'run_bottom': 'ลอยล่าง'
                };

                const LOTTERY_NAMES2: Record<string, string> = { 'thai': 'หวยไทย', 'lao': 'หวยลาว', 'hanoi': 'หวยฮานอย', 'stock': 'หวยหุ้น', 'yeekee': 'หวยยี่กี', 'other': 'อื่นๆ' };
                const lotteryDisplayName2 = activeRound.lottery_name || LOTTERY_NAMES2[groupLink.lottery_type] || groupLink.lottery_type.toUpperCase();
                let totalExcess = 0;
                // Group items by bet_type
                const betTypeOrder2 = ['run_top', 'run_bottom', 'pak_top', 'pak_bottom', '2_top', '2_front', '2_center', '2_run', '2_bottom', '3_top', '3_tod', '3_front', '3_back', '3_bottom', '4_set', '4_top', '4_tod', '4_float', '5_float', '6_top'];
                const grouped2: Record<string, typeof excessItems> = {};
                excessItems.forEach((item) => {
                  if (!grouped2[item.bet_type]) grouped2[item.bet_type] = [];
                  grouped2[item.bet_type].push(item);
                  totalExcess += item.amount;
                });

                let summaryText = `รายการเลขเกินอั้น ${lotteryDisplayName2}\nงวดวันที่: ${getRoundDisplayDate(activeRound, false)}\n`;
                if (excessItems.length > 0) {
                  summaryText += `จำนวน: ${excessItems.length} รายการ\n`;
                  summaryText += `รวมยอดเกิน: ฿${totalExcess.toLocaleString('th-TH')}\n`;
                }
                summaryText += `--------------------------\n`;

                const sortedTypes2 = Object.keys(grouped2).sort((a, b) => {
                  const idxA = betTypeOrder2.indexOf(a);
                  const idxB = betTypeOrder2.indexOf(b);
                  if (idxA === -1 && idxB === -1) return a.localeCompare(b);
                  if (idxA === -1) return 1;
                  if (idxB === -1) return -1;
                  return idxA - idxB;
                });
                sortedTypes2.forEach((betType, idx) => {
                  const items = grouped2[betType];
                  const label = LABELS[betType] || betType;
                  summaryText += `[${label}]\n`;
                  items.forEach((item) => {
                    if (betType === '4_set') {
                      const setPrice = activeRound.set_prices?.['4_top'] || 120;
                      const numSets = Math.round(item.amount / setPrice);
                      summaryText += `${item.numbers}=${numSets} ชุด\n`;
                    } else {
                      summaryText += `${item.numbers}=${item.amount}\n`;
                    }
                  });
                  if (idx < sortedTypes2.length - 1) {
                    summaryText += `---------------\n`;
                  }
                });
                summaryText += `--------------------------`;

                await sendLineReply(replyToken, {
                  type: "text",
                  text: summaryText + `\n\n⚠️ ต้องการตีออกยอดเกินอั้นทั้งหมดนี้หรือไม่?\n👉 กดปุ่ม "ตกลง" ด้านล่างเพื่อยืนยัน หรือกด "ยกเลิก" เพื่อยกเลิกรายการค่ะ`,
                  quickReply: {
                    items: [
                      {
                        type: "action",
                        action: {
                          type: "message",
                          label: "ตกลง",
                          text: "เกิน Y"
                        }
                      },
                      {
                        type: "action",
                        action: {
                          type: "message",
                          label: "ยกเลิก",
                          text: "ยกเลิก"
                        }
                      }
                    ]
                  }
                });
                continue;
              } else if (
                commandArgLower === 'เกิน y' || 
                commandArgLower === 'เกิน yes' || 
                commandArgLower === 'excess y' || 
                commandArgLower === 'excess yes' ||
                commandArgLower === 'เกิน ยืนยัน' ||
                commandArgLower === 'เกิน ตกลง' ||
                commandArgLower === 'ตกลง' ||
                commandArgLower === 'ยืนยัน'
              ) {
                const excessItems = await calculateRoundExcess(activeRound.id);
                if (excessItems.length === 0) {
                  await sendLineReply(replyToken, `ℹ️ ไม่มียอดเกินลิมิตให้ออกในงวดนี้ค่ะ`);
                  continue;
                }

                const result = await performLayoff(dealerId, activeRound.id, groupLink.lottery_type, excessItems);
                if (result.success && result.text) {
                  await sendLineReply(replyToken, result.text);
                } else {
                  await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาด: ${result.message}`);
                }
                continue;
              } else {
                let isManualConfirmed = false;
                let manualArg = commandArg;
                const manualMatch = commandArg.match(/\s+(ตกลง|ยืนยัน|y|yes)$/i);
                if (manualMatch) {
                  isManualConfirmed = true;
                  manualArg = commandArg.substring(0, manualMatch.index).trim();
                }

                // Preprocess manualArg to expand 'ก' suffix for permutations
                const preprocessedArg = (() => {
                  const lines = manualArg.split('\n');
                  const resultLines: string[] = [];
                  for (const line of lines) {
                    const trimmed = line.trim();
                    if (!trimmed) continue;
                    const match = trimmed.match(/^(\d+)\s+([^\d]+)\s+([\d*]+)(?:ก|ก\.)\s*$/i);
                    if (match) {
                      const numbers = match[1];
                      const typeStr = match[2];
                      const amountStr = match[3];
                      const perms = getPermutations(numbers);
                      perms.forEach(perm => {
                        resultLines.push(`${perm} ${typeStr} ${amountStr}`);
                      });
                    } else {
                      resultLines.push(line);
                    }
                  }
                  return resultLines.join('\n');
                })();

                const parsedBets = parseMultiLinePaste(preprocessedArg, groupLink.lottery_type, { 
                  x_separator_behavior: xSeparatorBehavior,
                  hyphen_separator_behavior: hyphenSeparatorBehavior,
                  three_digit_perm_mode: threeDigitPermMode,
                  asterisk_separator_behavior: asteriskSeparatorBehavior
                });
                if (parsedBets.length === 0) {
                  await sendLineReply(replyToken, `❌ รูปแบบคำสั่งตีออกไม่ถูกต้อง\n\n- ตีออกยอดเกิน: พิมพ์ /ตีออก หรือ /ตีออก เกิน\n- ตีออกเจาะจง: พิมพ์ /ตีออก [เลข] [ประเภท] [จำนวน]\n(เช่น /ตีออก 362 บน 200)`);
                  continue;
                }

                const itemsToTransfer: ExcessItem[] = [];
                const seenKeys = new Set<string>();

                parsedBets.forEach((b) => {
                  // 1. Primary bet
                  const mainBetType = b.betType;
                  let mainNumbers = b.numbers;
                  
                  if (mainBetType === '3_tod') {
                    mainNumbers = mainNumbers.split('').sort().join('');
                  }
                  
                  const key1 = `${mainBetType}|${mainNumbers}`;
                  if (!seenKeys.has(key1)) {
                    seenKeys.add(key1);
                    itemsToTransfer.push({
                      bet_type: mainBetType,
                      numbers: mainNumbers,
                      amount: b.amount
                    });
                  }

                  // 2. Handle amount2 / specialType (e.g. 100*50 or set bets)
                  if (b.amount2 !== null && b.amount2 > 0) {
                    if (b.specialType === 'tengTod') {
                      const todNumbers = b.numbers.split('').sort().join('');
                      const key2 = `3_tod|${todNumbers}`;
                      if (!seenKeys.has(key2)) {
                        seenKeys.add(key2);
                        itemsToTransfer.push({
                          bet_type: '3_tod',
                          numbers: todNumbers,
                          amount: b.amount2
                        });
                      }
                    } else if (b.specialType === 'reverse') {
                      const perms = getPermutations(b.numbers).filter(p => p !== b.numbers);
                      perms.forEach((perm) => {
                        const key2 = `${mainBetType}|${perm}`;
                        if (!seenKeys.has(key2)) {
                          seenKeys.add(key2);
                          itemsToTransfer.push({
                            bet_type: mainBetType,
                            numbers: perm,
                            amount: b.amount2
                          });
                        }
                      });
                    } else if (b.specialType === '3xPerm' || b.specialType === 'set3' || b.specialType === 'set6' || b.specialType?.startsWith('set')) {
                      const perms = getPermutations(b.numbers).filter(p => p !== b.numbers);
                      perms.forEach((perm) => {
                        const key2 = `${mainBetType}|${perm}`;
                        if (!seenKeys.has(key2)) {
                          seenKeys.add(key2);
                          itemsToTransfer.push({
                            bet_type: mainBetType,
                            numbers: perm,
                            amount: b.amount2 || b.amount
                          });
                        }
                      });
                    }
                  }
                });

                if (!isManualConfirmed) {
                  const totalAmount = itemsToTransfer.reduce((sum, item) => sum + item.amount, 0);
                  const lotteryName = activeRound.lottery_name || activeRound.lottery_type.toUpperCase();
                  const roundDateStr = getRoundDisplayDate(activeRound, false);

                  let previewText = `⚡ ยืนยันการตีออกตัวเลข\n`;
                  previewText += `ประเภทหวย: ${lotteryName}\n`;
                  if (roundDateStr) previewText += `งวดวันที่: ${roundDateStr}\n`;
                  previewText += `จำนวน: ${itemsToTransfer.length} รายการ\n`;
                  previewText += `💰 ยอดรวมตีออก: ฿${totalAmount.toLocaleString('th-TH')}\n`;
                  previewText += `--------------------------\n`;

                  const itemLines = itemsToTransfer.map(item => {
                    const label = getThaiBetTypeLabel(item.bet_type, activeRound.lottery_type);
                    return `• ${item.numbers} (${label}) = ฿${item.amount.toLocaleString('th-TH')}`;
                  });
                  previewText += itemLines.join('\n');
                  previewText += `\n--------------------------\n`;
                  previewText += `👉 กดปุ่ม "ตกลง" ด้านล่างเพื่อยืนยัน หรือกด "ยกเลิก" เพื่อยกเลิกรายการค่ะ`;

                  await sendLineReply(replyToken, {
                    type: "text",
                    text: previewText,
                    quickReply: {
                      items: [
                        {
                          type: "action",
                          action: {
                            type: "message",
                            label: "ตกลง",
                            text: `/ตีออก ${manualArg} ตกลง`
                          }
                        },
                        {
                          type: "action",
                          action: {
                            type: "message",
                            label: "ยกเลิก",
                            text: "ยกเลิก"
                          }
                        }
                      ]
                    }
                  });
                  continue;
                }

                const result = await performLayoff(dealerId, activeRound.id, groupLink.lottery_type, itemsToTransfer);
                if (result.success && result.text) {
                  await sendLineReply(replyToken, result.text);
                } else {
                  await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาด: ${result.message}`);
                }
                continue;
              }
            }

            // ─── COMMAND: /ตีออกเกิน ───
            if (text.startsWith('/ตีออกเกิน')) {
              if (!permissions.can_transfer) {
                await sendLineReply(replyToken, `❌ คุณไม่มีสิทธิ์ในการทำรายการตีออก`);
                continue;
              }

              const { data: activeRound } = await supabase
                .from('lottery_rounds')
                .select('id, round_date, close_time, set_prices, lottery_type')
                .eq('dealer_id', dealerId)
                .eq('lottery_type', groupLink.lottery_type)
                .in('status', ['open', 'closed', 'announced'])
                .is('dealer_deleted_at', null)
        .is('audit_locked_at', null)
                .order('created_at', { ascending: false })
                .limit(1)
                .maybeSingle();

              if (!activeRound) {
                await sendLineReply(replyToken, `❌ ไม่มีงวดที่กำลังเปิดรับแทงสำหรับหวยประเภท ${groupLink.lottery_type.toUpperCase()}`);
                continue;
              }

              const commandArg = text.substring('/ตีออกเกิน'.length).trim();
              if (!commandArg) {
                // Work exactly like '/ตีออก เกิน'
                const excessItems = await calculateRoundExcess(activeRound.id);
                if (excessItems.length === 0) {
                  await sendLineReply(replyToken, `ℹ️ ไม่มียอดเกินลิมิตให้ออกในงวดนี้ค่ะ`);
                  continue;
                }

                const LABELS: Record<string, string> = {
                  '2_top': '2 ตัวบน',
                  '2_bottom': '2 ตัวล่าง',
                  '2_run': '2 ตัวลอย',
                  '3_top': groupLink.lottery_type === 'lao' || groupLink.lottery_type === 'hanoi' ? '3 ตัวตรง' : '3 ตัวบน',
                  '3_tod': '3 ตัวโต๊ด',
                  '3_front': '3 ตัวหน้า',
                  '3_back': '3 ตัวหลัง',
                  '4_tod': '4 ตัวโต๊ด',
                  '4_set': '4 ตัวชุด', '4_a1': '4 ตัว A1', '4_b1': '4 ตัว B1', '4_c1': '4 ตัว C1', '4_small': '4 ตัวเล็ก (ล)', '4_big': '4 ตัวใหญ่ (ญ)',
                  '6_top': '6 ตัวบน',
                  '4_float': '4 ตัวลอยแพ',
                  '5_float': '5 ตัวลอยแพ',
                  'run_top': 'ลอยบน',
                  'run_bottom': 'ลอยล่าง'
                };

                const LOTTERY_NAMES2: Record<string, string> = { 'thai': 'หวยไทย', 'lao': 'หวยลาว', 'hanoi': 'หวยฮานอย', 'stock': 'หวยหุ้น', 'yeekee': 'หวยยี่กี', 'other': 'อื่นๆ' };
                const lotteryDisplayName2 = activeRound.lottery_name || LOTTERY_NAMES2[groupLink.lottery_type] || groupLink.lottery_type.toUpperCase();
                let totalExcess = 0;
                // Group items by bet_type
                const betTypeOrder2 = ['run_top', 'run_bottom', 'pak_top', 'pak_bottom', '2_top', '2_front', '2_center', '2_run', '2_bottom', '3_top', '3_tod', '3_front', '3_back', '3_bottom', '4_set', '4_top', '4_tod', '4_float', '5_float', '6_top'];
                const grouped2: Record<string, typeof excessItems> = {};
                excessItems.forEach((item) => {
                  if (!grouped2[item.bet_type]) grouped2[item.bet_type] = [];
                  grouped2[item.bet_type].push(item);
                  totalExcess += item.amount;
                });

                let summaryText = `รายการเลขเกินอั้น ${lotteryDisplayName2}\nงวดวันที่: ${getRoundDisplayDate(activeRound, false)}\n`;
                if (excessItems.length > 0) {
                  summaryText += `จำนวน: ${excessItems.length} รายการ\n`;
                  summaryText += `รวมยอดเกิน: ฿${totalExcess.toLocaleString('th-TH')}\n`;
                }
                summaryText += `--------------------------\n`;

                const sortedTypes2 = Object.keys(grouped2).sort((a, b) => {
                  const idxA = betTypeOrder2.indexOf(a);
                  const idxB = betTypeOrder2.indexOf(b);
                  if (idxA === -1 && idxB === -1) return a.localeCompare(b);
                  if (idxA === -1) return 1;
                  if (idxB === -1) return -1;
                  return idxA - idxB;
                });
                sortedTypes2.forEach((betType, idx) => {
                  const items = grouped2[betType];
                  const label = LABELS[betType] || betType;
                  summaryText += `[${label}]\n`;
                  items.forEach((item) => {
                    if (betType === '4_set') {
                      const setPrice = activeRound.set_prices?.['4_top'] || 120;
                      const numSets = Math.round(item.amount / setPrice);
                      summaryText += `${item.numbers}=${numSets} ชุด\n`;
                    } else {
                      summaryText += `${item.numbers}=${item.amount}\n`;
                    }
                  });
                  if (idx < sortedTypes2.length - 1) {
                    summaryText += `---------------\n`;
                  }
                });
                summaryText += `--------------------------`;

                await sendLineReply(replyToken, {
                  type: "text",
                  text: summaryText + `\n\n⚠️ ต้องการตีออกยอดเกินอั้นทั้งหมดนี้หรือไม่?\n👉 พิมพ์ Y หรือกดปุ่มด้านล่างเพื่อยืนยันการทำรายการค่ะ`,
                  quickReply: {
                    items: [
                      {
                        type: "action",
                        action: {
                          type: "message",
                          label: "Y (ยืนยัน)",
                          text: "Y"
                        }
                      },
                      {
                        type: "action",
                        action: {
                          type: "message",
                          label: "ยกเลิก",
                          text: "ยกเลิก"
                        }
                      }
                    ]
                  }
                });
                continue;
              }

              const lines = commandArg.split('\n').map(l => l.trim()).filter(Boolean);
              const filters: { numbers: string[]; betTypes: string[] }[] = [];
              
              for (const line of lines) {
                const match = line.match(/^([\d,\s]+)\s+(.+)$/);
                if (!match) continue;
                
                const numbersPart = match[1];
                const restPart = match[2].trim().toLowerCase();
                
                const inputNumbers = numbersPart.split(/[\s,]+/).map(n => n.trim()).filter(n => /^\d+$/.test(n));
                if (inputNumbers.length === 0) continue;
                
                // Check permutation flag and type
                const isPermuted = restPart.includes('ก') || restPart.includes('กลับ') || restPart.endsWith('บก') || restPart.endsWith('ลก');
                const isTod = restPart.includes('โต๊ด') || restPart.includes('ต');
                const isBottom = !isTod && (restPart.includes('ล') || restPart.includes('ล่าง'));
                const isTop = !isTod && !isBottom; // Default to top only if not tod and not bottom

                const targetNumbers: string[] = [];
                const targetBetTypesSet = new Set<string>();
                
                inputNumbers.forEach(num => {
                  const perms = isPermuted ? getPermutations(num) : [num];
                  
                  if (isTod) {
                    if (num.length === 3) {
                      targetBetTypesSet.add('3_tod');
                      perms.forEach(p => {
                        targetNumbers.push(p.split('').sort().join(''));
                      });
                    }
                  } else {
                    perms.forEach(p => targetNumbers.push(p));
                    if (restPart.includes('บ') || restPart.includes('บน') || (!isBottom)) {
                      if (num.length === 3) targetBetTypesSet.add('3_top');
                      else if (num.length === 2) targetBetTypesSet.add('2_top');
                    }
                    if (isBottom) {
                      if (num.length === 3) targetBetTypesSet.add('3_bottom');
                      else if (num.length === 2) targetBetTypesSet.add('2_bottom');
                    }
                  }
                });

                filters.push({
                  numbers: Array.from(new Set(targetNumbers)),
                  betTypes: Array.from(targetBetTypesSet)
                });
              }

              if (filters.length === 0) {
                await sendLineReply(replyToken, `❌ รูปแบบเงื่อนไขการตีออกเกินไม่ถูกต้อง`);
                continue;
              }

              // Fetch current excess items
              const excessItems = await calculateRoundExcess(activeRound.id);
              if (excessItems.length === 0) {
                await sendLineReply(replyToken, `ℹ️ ไม่มียอดเกินลิมิตในงวดนี้ค่ะ`);
                continue;
              }

              // Filter excess items matching our filters
              const itemsToTransfer: ExcessItem[] = [];
              excessItems.forEach(item => {
                const matched = filters.some(f => {
                  return f.betTypes.includes(item.bet_type) && f.numbers.includes(item.numbers);
                });
                if (matched) {
                  itemsToTransfer.push(item);
                }
              });

              if (itemsToTransfer.length === 0) {
                await sendLineReply(replyToken, `ℹ️ ไม่พบเลขตามเงื่อนไขที่ระบุที่มียอดเกินอั้นในขณะนี้ค่ะ`);
                continue;
              }

              const result = await performLayoff(dealerId, activeRound.id, groupLink.lottery_type, itemsToTransfer);
              if (result.success && result.text) {
                await sendLineReply(replyToken, result.text);
              } else {
                await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาด: ${result.message}`);
              }
              continue;
            }

            // ─── COMMAND: /เอาคืน [ครั้งที่ตีออก] ───
            if (text.startsWith('/เอาคืน') || text.startsWith('/return')) {
              if (!permissions.can_transfer) {
                await sendLineReply(replyToken, `❌ คุณไม่มีสิทธิ์ในการเอาคืนยอดตีออก`);
                continue;
              }

              const { data: activeRound } = await supabase
                .from('lottery_rounds')
                .select('id, round_date, close_time, set_prices, lottery_type')
                .eq('dealer_id', dealerId)
                .eq('lottery_type', groupLink.lottery_type)
                .in('status', ['open', 'closed', 'announced'])
                .is('dealer_deleted_at', null)
        .is('audit_locked_at', null)
                .order('created_at', { ascending: false })
                .limit(1)
                .maybeSingle();

              if (!activeRound) {
                await sendLineReply(replyToken, `❌ ไม่มีงวดที่กำลังเปิดรับแทงสำหรับหวยประเภท ${groupLink.lottery_type.toUpperCase()}`);
                continue;
              }

              let returnArg = '';
              if (text.startsWith('/return')) {
                returnArg = text.substring('/return'.length).trim();
              } else {
                returnArg = text.substring('/เอาคืน'.length).trim();
              }

              const { data: transfers, error: trErr } = await supabase
                .from('bet_transfers')
                .select('*')
                .eq('round_id', activeRound.id);

              if (trErr) {
                await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาดในการดึงข้อมูลรายการตีออก`);
                continue;
              }

              const activeTransfers = (transfers || []).filter((t: any) => t.status !== 'returned');

              if (activeTransfers.length === 0) {
                await sendLineReply(replyToken, `ℹ️ ยังไม่มีรายการตีออกที่สามารถเอาคืนได้ในงวดนี้ค่ะ`);
                continue;
              }

              // Group by batch using the SAME numbering as the /ตีออก listing
              const batchesMap: Record<string, {
                batchId: string;
                createdAt: string;
                  targetDealer: string;
                transfers: any[];
                totalAmount: number;
              }> = {};

              activeTransfers.forEach((t: any) => {
                const bId = t.transfer_batch_id || `single_${t.id}`;
                if (!batchesMap[bId]) {
                  batchesMap[bId] = {
                    batchId: bId,
                    createdAt: t.created_at || new Date().toISOString(),
                    targetDealer: t.target_dealer_name || 'ไม่ระบุชื่อ',
                    transfers: [],
                    totalAmount: 0
                  };
                }
                batchesMap[bId].transfers.push(t);
                batchesMap[bId].totalAmount += Number(t.amount || 0);
              });

              // Sort ascending by time so ครั้งที่ 1 = ตีออกครั้งแรก, ครั้งล่าสุด = เลขสูงสุด
              const sortedBatches = Object.values(batchesMap).sort((a, b) =>
                new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
              );

              const LABELS: Record<string, string> = {
                '2_top': '2 ตัวบน',
                '2_bottom': '2 ตัวล่าง',
                '2_run': '2 ตัวลอย',
                '3_top': groupLink.lottery_type === 'lao' || groupLink.lottery_type === 'hanoi' ? '3 ตัวตรง' : '3 ตัวบน',
                '3_tod': '3 ตัวโต๊ด',
                '3_front': '3 ตัวหน้า',
                '3_back': '3 ตัวหลัง',
                '4_tod': '4 ตัวโต๊ด',
                '4_set': '4 ตัวชุด', '4_a1': '4 ตัว A1', '4_b1': '4 ตัว B1', '4_c1': '4 ตัว C1', '4_small': '4 ตัวเล็ก (ล)', '4_big': '4 ตัวใหญ่ (ญ)',
                '6_top': '6 ตัวบน',
                '4_float': '4 ตัวลอยแพ',
                '5_float': '5 ตัวลอยแพ',
                'run_top': 'ลอยบน',
                'run_bottom': 'ลอยล่าง'
              };

              const setPrice = activeRound.set_prices?.['4_top'] || 120;
              const formatBatchItems = (batch: any): string => {
                let s = '';
                batch.transfers.forEach((t: any) => {
                  if (t.bet_type === '4_set') {
                    const numSets = Math.round(Number(t.amount) / setPrice);
                    s += `${t.numbers}=${numSets} ชุด [${LABELS[t.bet_type] || t.bet_type}]\n`;
                  } else {
                    s += `${t.numbers}=${Number(t.amount)} [${LABELS[t.bet_type] || t.bet_type}]\n`;
                  }
                });
                return s;
              };

              const argParts = returnArg.split(/\s+/).filter(Boolean);

              // No number provided → list the batches that can be returned
              if (argParts.length === 0) {
                let listText = `📋 รายการตีออกที่เอาคืนได้ (${groupLink.lottery_type.toUpperCase()})\n`;
                listText += `งวดวันที่: ${getRoundDisplayDate(activeRound, false)}\n`;
                listText += `--------------------------\n`;
                sortedBatches.forEach((batch, index) => {
                  const dateObj = new Date(batch.createdAt);
                  const timeStr = dateObj.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' }) + ' น.';
                  listText += `ครั้งที่ ${index + 1} (${timeStr}) → ${batch.targetDealer}\n`;
                  listText += `ยอดส่ง: ฿${Math.round(batch.totalAmount).toLocaleString('th-TH')}\n`;
                  listText += `--------------------------\n`;
                });
                listText += `👉 พิมพ์ /เอาคืน [ครั้งที่] เพื่อเลือกเอาคืน เช่น /เอาคืน ${sortedBatches.length}`;
                await sendLineReply(replyToken, listText);
                continue;
              }

              const batchNumber = parseInt(argParts[0], 10);
              if (isNaN(batchNumber) || batchNumber < 1 || batchNumber > sortedBatches.length) {
                await sendLineReply(replyToken, `❌ หมายเลขครั้งที่ตีออกไม่ถูกต้อง (มีทั้งหมด ${sortedBatches.length} ครั้ง)\n👉 พิมพ์ /เอาคืน เพื่อดูรายการทั้งหมดค่ะ`);
                continue;
              }

              const targetBatch = sortedBatches[batchNumber - 1];
              const confirmToken = (argParts[1] || '').toLowerCase();
              const isConfirmed = confirmToken === 'ยืนยัน' || confirmToken === 'y' || confirmToken === 'yes';
              const isCancelled = confirmToken === 'ยกเลิก' || confirmToken === 'n' || confirmToken === 'no';

              // Cancelled → abort the return
              if (isCancelled) {
                await sendLineReply(replyToken, `❌ ยกเลิกการเอาคืน ครั้งที่ ${batchNumber} เรียบร้อยแล้วค่ะ (ยังไม่มีการเปลี่ยนแปลงใด ๆ)`);
                continue;
              }

              // Not confirmed yet → ask Yes/No
              if (!isConfirmed) {
                let confirmText = `⚠️ ต้องการเอาคืนยอดตีออก ครั้งที่ ${batchNumber} นี้หรือไม่?\n`;
                confirmText += `ส่งให้: ${targetBatch.targetDealer}\n`;
                confirmText += `--------------------------\n`;
                confirmText += formatBatchItems(targetBatch);
                confirmText += `--------------------------\n`;
                confirmText += `ยอดรวม: ฿${Math.round(targetBatch.totalAmount).toLocaleString('th-TH')}\n\n`;
                confirmText += `👉 กดปุ่มด้านล่าง หรือพิมพ์ "/เอาคืน ${batchNumber} ยืนยัน" เพื่อยืนยัน / "/เอาคืน ${batchNumber} ยกเลิก" เพื่อยกเลิกค่ะ`;

                await sendLineReply(replyToken, {
                  type: "text",
                  text: confirmText,
                  quickReply: {
                    items: [
                      {
                        type: "action",
                        action: {
                          type: "message",
                          label: `ยืนยัน (Yes)`,
                          text: `/เอาคืน ${batchNumber} ยืนยัน`
                        }
                      },
                      {
                        type: "action",
                        action: {
                          type: "message",
                          label: `ยกเลิก (No)`,
                          text: `/เอาคืน ${batchNumber} ยกเลิก`
                        }
                      }
                    ]
                  }
                });
                continue;
              }

              // Confirmed → perform the return
              const result = await performReturnBatch(targetBatch.transfers);
              if (result.success) {
                let okText = `✅ เอาคืนยอดตีออก ครั้งที่ ${batchNumber} สำเร็จแล้วค่ะ!\n`;
                okText += `--------------------------\n`;
                okText += formatBatchItems(targetBatch);
                okText += `--------------------------\n`;
                okText += `ยอดที่เอาคืน: ฿${Math.round(targetBatch.totalAmount).toLocaleString('th-TH')}`;
                await sendLineReply(replyToken, okText);
              } else {
                await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาด: ${result.message}`);
              }
              continue;
            }

            // ─── COMMAND: /ส่งแทน ───
            if (text.startsWith('/ส่งแทน')) {
              try {
                const param = text.substring('/ส่งแทน'.length).trim();
                
                if (param === '') {
                  const staffRepId = groupLink.allow_staff_bet ? resolveStaffRepresentativeProfileId(groupLink) : null;
                  const activeMemberId = isSinglePrimaryGroup(groupLink)
                    ? staffRepId
                    : (groupLink.impersonate_user_id || staffRepId);
                  if (activeMemberId) {
                    const { data: impProfile } = await supabase
                      .from('profiles')
                      .select('full_name, member_code')
                      .eq('id', activeMemberId)
                      .maybeSingle();
                    
                    const name = impProfile?.full_name || '-';
                    const code = impProfile?.member_code || '-';
                    
                    const TYPE_NAMES: Record<string, string> = {
                      lao: 'หวยลาว', thai: 'หวยไทย', hanoi: 'หวยฮานอย', stock: 'หวยหุ้น', yeekee: 'หวยยี่กี'
                    };
                    const ltype = groupLink.lottery_type || 'thai';
                    const ltypeThai = TYPE_NAMES[ltype.toLowerCase()] || ltype;

                    const { data: dealerProfile } = await supabase
                      .from('profiles')
                      .select('full_name')
                      .eq('id', groupLink.dealer_id)
                      .maybeSingle();
                    const dealerName = dealerProfile?.full_name || 'เจ้ามือ';

                    await sendLineReply(replyToken, `แอดมินกลุ่มนี้ส่งเภา ${dealerName} ในชื่อบัญชี ${name} id ${code} ประเภท ${ltypeThai}`);
                  } else {
                    await sendLineReply(replyToken, `กลุ่มนี้ปิดการส่งเลขแทนบัญชีอื่น`);
                  }
                  continue;
                }

                if (param.toLowerCase() === 'ปิด') {
                  const { error: updateErr } = await supabase
                    .from('line_groups')
                    .update({ 
                      impersonate_user_id: null, 
                      staff_member_id: null,
                      allow_staff_bet: false,
                      updated_at: new Date().toISOString() 
                    })
                    .eq('line_group_id', groupId);

                  if (updateErr) {
                    console.error("Error disabling impersonation:", updateErr);
                    await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาดในการยกเลิกการส่งแทน`);
                  } else {
                    await sendLineReply(replyToken, `✅ ปิดระบบส่งแทนสมาชิกเรียบร้อยแล้ว (การแทงหลังจากนี้จะเป็นของแอดมินหรือสมาชิกตัวแทนกลุ่มตามปกติ)`);
                  }
                  continue;
                }

                if (isSinglePrimaryGroup(groupLink)) {
                  await sendLineReply(
                    replyToken,
                    `ℹ️ กลุ่มนี้ตั้งค่ารูปแบบ "บัญชีหลักเดียว" การส่งเลขแทนจะเข้าบัญชีหลักของกลุ่มอัตโนมัติค่ะ\n(หากต้องการเปลี่ยนเป็นบัญชีอื่น กรุณาปรับรูปแบบกลุ่มเป็น "กลุ่มรวม" ในหน้าตั้งค่า LINE Bot)`
                  );
                  continue;
                }

                let searchKey = param;
                const isUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(searchKey);
                let query = supabase.from('profiles').select('id, full_name, role, is_active, member_code').eq('is_active', true);
                if (isUUID) {
                  query = query.eq('id', searchKey);
                } else if (/^\d{5}$/.test(searchKey)) {
                  query = query.eq('member_code', searchKey);
                } else {
                  query = query.ilike('full_name', `%${searchKey}%`);
                }
                const { data: matchedProfiles, error: searchErr } = await query;

                if (searchErr) {
                  console.error("Error searching member for impersonation:", searchErr);
                  await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาดในระบบค้นหาข้อมูลสมาชิก`);
                  continue;
                }

                if (!matchedProfiles || matchedProfiles.length === 0) {
                  await sendLineReply(replyToken, `❌ ไม่พบสมาชิกที่มีชื่อหรือตรงกับ "${searchKey}"`);
                  continue;
                }

                const activeMemberProfiles = [];
                for (const p of matchedProfiles) {
                  const { data: mship } = await supabase
                    .from('user_dealer_memberships')
                    .select('id')
                    .eq('user_id', p.id)
                    .eq('dealer_id', dealerId)
                    .eq('status', 'active')
                    .maybeSingle();
                  if (mship) {
                    activeMemberProfiles.push(p);
                  }
                }

                if (activeMemberProfiles.length === 0) {
                  await sendLineReply(replyToken, `❌ ไม่พบสมาชิกที่ตรงกับ "${searchKey}" ในบัญชีร้านค้าของคุณ`);
                  continue;
                }

                let targetProfile = activeMemberProfiles[0];
                if (activeMemberProfiles.length > 1) {
                  const exactMatch = activeMemberProfiles.find(p => p.full_name?.trim() === searchKey);
                  if (exactMatch) {
                    targetProfile = exactMatch;
                  } else {
                    const matchedList = activeMemberProfiles.map(p => `- ${p.full_name}`).join('\n');
                    await sendLineReply(replyToken, `⚠️ พบสมาชิกมากกว่า 1 คนตรงกับ "${searchKey}" ในร้านค้าของคุณ:\n${matchedList}\nกรุณาระบุชื่อให้ชัดเจนขึ้น`);
                    continue;
                  }
                }

                const { error: updateErr } = await supabase
                  .from('line_groups')
                  .update({ 
                    impersonate_user_id: targetProfile.id, 
                    staff_member_id: targetProfile.id,
                    allow_staff_bet: true,
                    updated_at: new Date().toISOString() 
                  })
                  .eq('line_group_id', groupId);

                if (updateErr) {
                  console.error("Error enabling impersonation:", updateErr);
                  await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาดในการตั้งค่าส่งแทน`);
                } else {
                  const codeStr = targetProfile.member_code ? ` (รหัส: ${targetProfile.member_code})` : '';
                  await sendLineReply(replyToken, `✅ เปิดระบบส่งแทน: สำหรับการแทงหลังจากนี้ในกลุ่มนี้ จะบันทึกเข้าบัญชีของ คุณ "${targetProfile.full_name}"${codeStr} เสมอ\n(พิมพ์ "/ส่งแทน ปิด" เพื่อยกเลิกระบบส่งแทน)`);
                }
              } catch (err: any) {
                console.error("Error in /ส่งแทน command:", err);
                await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาดในการทำรายการ: ${err.message}`);
              }
              continue;
            }

            // ─── COMMAND: /ประกาศ ───
            if (text.startsWith('/ประกาศ')) {
              if (showOwnOnly) {
                await sendLineReply(replyToken, `❌ คุณไม่มีสิทธิ์ใช้งานคำสั่งนี้`);
                continue;
              }

              const param = text.substring('/ประกาศ'.length).trim();
              if (param === '') {
                await sendLineReply(replyToken, `❌ กรุณาระบุข้อความประกาศด้วยค่ะ\n\nตัวอย่างการใช้งาน:\n/ประกาศ\nสวัสดีค่ะวันนี้ปิดรับแทงหวยเวลา 15:00 น.`);
                continue;
              }

              const announceMsg = `📢 ประกาศจากเภา:\n${param}`;

              // Reply immediately in current group so Official Bot responds instantly
              await sendLineReply(replyToken, announceMsg);

              // Broadcast push to active groups of this dealer matching current lottery_type
              const currentLotteryType = groupLink?.lottery_type || privateSession?.lottery_type;
              console.log(`[/ประกาศ] dealerId=${dealerId}, currentGroupId=${groupId}, lotteryType=${currentLotteryType}`);
              let groupsQuery = supabase
                .from('line_groups')
                .select('line_group_id')
                .eq('dealer_id', dealerId)
                .eq('is_active', true);

              if (currentLotteryType) {
                groupsQuery = groupsQuery.eq('lottery_type', currentLotteryType);
              }

              const { data: rawGroups, error: groupsErr } = await groupsQuery;

              console.log(`[/ประกาศ] rawGroups count=${rawGroups?.length ?? 0}, err=${groupsErr?.message ?? 'none'}`);

              if (rawGroups && rawGroups.length > 0) {
                const uniqueGroupIds = Array.from(new Set(rawGroups.map(g => g.line_group_id).filter(Boolean)));
                console.log(`[/ประกาศ] Pushing to groups: ${JSON.stringify(uniqueGroupIds)}`);
                await Promise.allSettled(
                  uniqueGroupIds.map(async (targetGroupId) => {
                    if (targetGroupId === groupId || (groupId && targetGroupId.toLowerCase() === groupId.toLowerCase())) {
                      console.log(`[/ประกาศ] Skipping current group ${targetGroupId}`);
                      return; // skip current group (already replied)
                    }
                    try {
                      console.log(`[/ประกาศ] Pushing to ${targetGroupId}...`);
                      await sendLinePush(targetGroupId, announceMsg, dealerId);
                      console.log(`[/ประกาศ] Push OK to ${targetGroupId}`);
                    } catch (e) {
                      console.error(`[/ประกาศ] Failed push to ${targetGroupId}:`, e);
                    }
                  })
                );
              } else {
                console.log(`[/ประกาศ] No other groups found for dealer ${dealerId} with lottery_type ${currentLotteryType}`);
              }
              continue;
            }

            // ─── COMMAND: /โพยปิดหมด หรือ /โพยเปิดหมด หรือ /โพยปิด [รหัส] หรือ /โพยเปิด [รหัส] หรือ /โพยเต็ม [รหัส] หรือ /โพยย่อ [รหัส] หรือ /โพยเต็มหมด หรือ /โพยย่อหมด ───
            const isGlobalOrSpecificPoyCmd = 
              normText === '/โพยปิดหมด' ||
              normText === '/โพยเปิดหมด' ||
              normText === '/โพยปกติ' ||
              normText === '/โพยเต็มหมด' ||
              normText === '/โพยย่อหมด' ||
              normText.startsWith('/โพยปิด ') ||
              normText.startsWith('/โพยเปิด ') ||
              normText.startsWith('/โพยเต็ม ') ||
              normText.startsWith('/โพยย่อ ');

            if (isGlobalOrSpecificPoyCmd) {
              if (!isStaff && (!manager || manager.role !== 'admin')) {
                await sendLineReply(replyToken, `❌ เฉพาะเจ้ามือ แอดมิน หรือผู้จัดการหลักเท่านั้นที่มีสิทธิ์ใช้งานคำสั่งนี้`);
                continue;
              }

              // Determine command prefix and arguments
              let commandPrefix = '';
              let isSpecific = false;
              if (normText.startsWith('/โพยปิดหมด')) {
                commandPrefix = '/โพยปิดหมด';
              } else if (normText.startsWith('/โพยเปิดหมด')) {
                commandPrefix = '/โพยเปิดหมด';
              } else if (normText.startsWith('/โพยเต็มหมด')) {
                commandPrefix = '/โพยเต็มหมด';
              } else if (normText.startsWith('/โพยย่อหมด')) {
                commandPrefix = '/โพยย่อหมด';
              } else if (normText.startsWith('/โพยปกติ ')) {
                commandPrefix = '/โพยปกติ ';
                isSpecific = true;
              } else if (normText.startsWith('/โพยปกติ')) {
                commandPrefix = '/โพยปกติ';
              } else if (normText.startsWith('/โพยปิด ')) {
                commandPrefix = '/โพยปิด ';
                isSpecific = true;
              } else if (normText.startsWith('/โพยเปิด ')) {
                commandPrefix = '/โพยเปิด ';
                isSpecific = true;
              } else if (normText.startsWith('/โพยเต็ม ')) {
                commandPrefix = '/โพยเต็ม ';
                isSpecific = true;
              } else if (normText.startsWith('/โพยย่อ ')) {
                commandPrefix = '/โพยย่อ ';
                isSpecific = true;
              }

              if (isSpecific) {
                const searchKey = normText.substring(commandPrefix.length).trim();
                if (!searchKey) {
                  await sendLineReply(replyToken, `❌ กรุณาระบุรหัสสมาชิกหรือชื่อสมาชิกที่ต้องการดำเนินการ เช่น /โพยปิด 00012`);
                  continue;
                }

                const isUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(searchKey);
                let query = supabase.from('profiles').select('id, full_name, role, is_active, member_code, line_user_id, admin_poy_display').eq('is_active', true);
                if (isUUID) {
                  query = query.eq('id', searchKey);
                } else if (/^\d+$/.test(searchKey)) {
                  query = query.eq('member_code', searchKey);
                } else {
                  query = query.ilike('full_name', `%${searchKey}%`);
                }
                const { data: matchedProfiles, error: searchErr } = await query;

                if (searchErr) {
                  console.error("Error searching member for specific poy:", searchErr);
                  await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาดในการค้นหาข้อมูลสมาชิก`);
                  continue;
                }

                if (!matchedProfiles || matchedProfiles.length === 0) {
                  await sendLineReply(replyToken, `❌ ไม่พบสมาชิกที่มีรหัสหรือชื่อตรงกับ "${searchKey}"`);
                  continue;
                }

                const targetProfile = matchedProfiles[0];

                // Verify membership in dealer
                const { data: mship } = await supabase
                  .from('user_dealer_memberships')
                  .select('id')
                  .eq('user_id', targetProfile.id)
                  .eq('dealer_id', dealerId)
                  .eq('status', 'active')
                  .maybeSingle();

                if (!mship) {
                  await sendLineReply(replyToken, `❌ สมาชิก "${targetProfile.full_name}" (รหัส: ${targetProfile.member_code || '-'}) ไม่ได้เป็นสมาชิกที่อนุมัติของร้านค้านี้`);
                  continue;
                }

                const isClosingCmd = commandPrefix === '/โพยปิด ';
                const isFullCmd = commandPrefix === '/โพยเต็ม ';
                const isShortCmd = commandPrefix === '/โพยย่อ ';
                const isNormalCmd = commandPrefix === '/โพยปกติ ';
                const targetAdminMode = isClosingCmd ? 'force_close' : ((isFullCmd || isShortCmd || commandPrefix === '/โพยเปิด ') ? 'force_open' : 'normal');
                const targetLineMode = isClosingCmd ? 'none' : (isFullCmd ? 'full' : 'short');
                const lotName = groupLink.lottery_type === 'lao' ? 'หวยลาว' : groupLink.lottery_type === 'thai' ? 'หวยไทย' : groupLink.lottery_type === 'hanoi' ? 'หวยฮานอย' : groupLink.lottery_type === 'stock' ? 'หวยหุ้น' : 'หวยประเภทนี้';
                let actionLabel = '';
                if (isClosingCmd) {
                  actionLabel = `ปิดการแสดงผลโพยเด็ดขาดสำหรับกลุ่ม${lotName}`;
                } else if (isFullCmd) {
                  actionLabel = `เปิดการแสดงผลโพยเต็มเด็ดขาดเป็นข้อยกเว้นสำหรับกลุ่ม${lotName}`;
                } else if (isShortCmd || commandPrefix === '/โพยเปิด ') {
                  actionLabel = `เปิดการแสดงผลโพยย่อเด็ดขาดเป็นข้อยกเว้นสำหรับกลุ่ม${lotName}`;
                } else {
                  actionLabel = `เคารพสิทธิ์ตั้งค่าส่วนบุคคลตามปกติสำหรับกลุ่ม${lotName}`;
                }

                // Fetch all groups of this dealer sharing the same lottery_type
                const { data: grps } = await supabase
                  .from('line_groups')
                  .select('line_group_id')
                  .eq('dealer_id', dealerId)
                  .eq('lottery_type', groupLink.lottery_type);
                 
                const grpIds = (grps || []).map(g => g.line_group_id).filter(Boolean);

                let memberUpdateQuery = supabase
                  .from('line_group_members')
                  .update({ 
                    admin_poy_display: targetAdminMode,
                    poy_display: targetLineMode
                  })
                  .in('line_group_id', grpIds);
                 
                if (targetProfile.line_user_id) {
                  memberUpdateQuery = memberUpdateQuery.or(`user_id.eq.${targetProfile.id},line_user_id.eq.${targetProfile.line_user_id}`);
                } else {
                  memberUpdateQuery = memberUpdateQuery.eq('user_id', targetProfile.id);
                }
                const { error: updateErr } = await memberUpdateQuery;

                if (updateErr) {
                  console.error("Error updating member specific poy display:", updateErr);
                  await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาดในการตั้งค่าการแสดงผลโพยของสมาชิก`);
                } else {
                  const codeStr = targetProfile.member_code ? ` (รหัส: ${targetProfile.member_code})` : '';
                  await sendLineReply(replyToken, `✅ ตั้งค่าการแสดงผลโพยของ คุณ ${targetProfile.full_name}${codeStr} เป็น: "${actionLabel}" เรียบร้อยแล้วค่ะ!`);
                }
                continue;
              } else {
                // Group lottery type scoped commands (ปิดหมด/เปิดหมด ทุกกลุ่มของหวยประเภทนี้)
                const lotName = groupLink.lottery_type === 'lao' ? 'หวยลาว' : groupLink.lottery_type === 'thai' ? 'หวยไทย' : groupLink.lottery_type === 'hanoi' ? 'หวยฮานอย' : groupLink.lottery_type === 'stock' ? 'หวยหุ้น' : 'หวยประเภทนี้';

                if (commandPrefix === '/โพยเต็มหมด' || commandPrefix === '/โพยย่อหมด') {
                  const targetFormat = commandPrefix === '/โพยเต็มหมด' ? 'full' : 'short';
                  const label = commandPrefix === '/โพยเต็มหมด' ? `เปิดการแสดงผลโพยเต็มของทุกกลุ่มที่ผูกกับ ${lotName}` : `เปิดการแสดงผลโพยย่อของทุกกลุ่มที่ผูกกับ ${lotName}`;

                  const { error: updateErr } = await supabase
                    .from('line_groups')
                    .update({ 
                      poy_format: targetFormat
                    })
                    .eq('dealer_id', dealerId)
                    .eq('lottery_type', groupLink.lottery_type);

                  if (updateErr) {
                    console.error("Error setting bulk poy format:", updateErr);
                    await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาดในการตั้งค่าระบบแสดงผลหวย ${lotName}`);
                  } else {
                    groupLink.poy_format = targetFormat;
                    await sendLineReply(replyToken, `✅ ทำการ "${label}" เรียบร้อยแล้วค่ะ!`);
                  }
                  continue;
                }

                let dealerPoyMode = 'normal';
                let poyMode = 'open';
                let label = `เคารพสิทธิ์ตั้งค่าส่วนบุคคลตามปกติของทุกกลุ่มที่ผูกกับ ${lotName}`;
                
                if (commandPrefix === '/โพยปิดหมด') {
                  dealerPoyMode = 'force_close';
                  poyMode = 'close';
                  label = `ปิดการแสดงผลของทุกคนในทุกกลุ่มที่ผูกกับ ${lotName}`;
                } else if (commandPrefix === '/โพยเปิดหมด') {
                  dealerPoyMode = 'force_open';
                  poyMode = 'open';
                  label = `เปิดการแสดงผลของทุกคนในทุกกลุ่มที่ผูกกับ ${lotName}`;
                } else if (commandPrefix === '/โพยปกติ') {
                  dealerPoyMode = 'normal';
                  poyMode = 'open';
                  label = `ตั้งค่าเป็นระบบปกติของทุกกลุ่มที่ผูกกับ ${lotName}`;
                }

                const { error: updateErr } = await supabase
                  .from('line_groups')
                  .update({ 
                    dealer_poy_display: dealerPoyMode,
                    poy_display: poyMode
                  })
                  .eq('dealer_id', dealerId)
                  .eq('lottery_type', groupLink.lottery_type);

                if (updateErr) {
                  console.error("Error setting group lottery poy display:", updateErr);
                  await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาดในการตั้งค่าระบบแสดงผลหวย ${lotName}`);
                  continue;
                }

                // Update local object reference
                groupLink.dealer_poy_display = dealerPoyMode;
                groupLink.poy_display = poyMode;

                await sendLineReply(replyToken, `✅ ตั้งค่าระบบใบโพยสลากเรียบร้อยแล้ว:\n👉 "${label}"\n(การตั้งค่ารายบุคคลของสมาชิกที่แอดมินกำหนดข้อยกเว้นไว้จะยังคงอยู่ปกติ)`);
                continue;
              }
            }

            // ─── COMMAND: /คำสั่ง หรือ /help ───
            if (text.startsWith('/คำสั่ง') || text.startsWith('/help')) {
              const lotteryLabel = groupLink.lottery_type?.toUpperCase() || 'LAO';

              // Helper to create a command row
              const cmdRow = (cmd: string, desc: string, marginTop: string = 'sm') => ({
                "type": "box",
                "layout": "vertical",
                "margin": marginTop,
                "paddingAll": "sm",
                "backgroundColor": "#1a1a2e22",
                "cornerRadius": "md",
                "contents": [
                  { "type": "text", "text": cmd, "size": "sm", "weight": "bold", "color": "#E2B44D", "wrap": true },
                  { "type": "text", "text": desc, "size": "xs", "color": "#cccccc", "wrap": true, "margin": "xs" }
                ]
              });

              // Helper to create a section header inside body
              const sectionHeader = (emoji: string, title: string, marginTop: string = 'lg') => ({
                "type": "text",
                "text": `${emoji} ${title}`,
                "size": "sm",
                "weight": "bold",
                "color": "#ffffff",
                "margin": marginTop
              });

              if (showOwnOnly) {
                // ─── Member View: Single bubble ───
                const memberFlexMessage = {
                  "type": "flex",
                  "altText": `💡 คำสั่งบอทสำหรับสมาชิก (${lotteryLabel})`,
                  "contents": {
                    "type": "bubble",
                    "size": "mega",
                    "header": {
                      "type": "box",
                      "layout": "vertical",
                      "backgroundColor": "#1B6B3A",
                      "paddingAll": "lg",
                      "contents": [
                        { "type": "text", "text": `💡 คำสั่งสำหรับสมาชิก`, "weight": "bold", "size": "lg", "color": "#ffffff" },
                        { "type": "text", "text": `กลุ่มหวย ${lotteryLabel}`, "size": "xs", "color": "#a7f3d0", "margin": "xs" }
                      ]
                    },
                    "body": {
                      "type": "box",
                      "layout": "vertical",
                      "backgroundColor": "#1a1a2e",
                      "paddingAll": "lg",
                      "contents": [
                        cmdRow("/สรุป", "สรุปยอดแทง ส่วนลด ค่าคอม ถูกรางวัล ยอดสุทธิ ของตัวเองในงวดนี้", "none"),
                        cmdRow("/สรุป [งวดวันที่]", "ดูสรุปย้อนหลัง เช่น /สรุป 10-6-69"),
                        cmdRow("/ยอด หรือ /ยอดรวม", "สรุปยอดรวมแทงทั้งหมดของตัวเองในงวดนี้"),
                        cmdRow("/โพย หรือ /bill", "ดูรายการบิลโพยของตัวเองในงวดนี้"),
                        cmdRow("/ยกเลิก", "ยกเลิกใบโพยล่าสุดของตัวเอง"),
                        cmdRow("/บช", "ดูรายการบัญชีธนาคารของตัวเอง"),
                        cmdRow("/เพิ่ม บช", "เพิ่มบัญชีธนาคาร (พิมพ์ 3 บรรทัด: ธนาคาร / เลขบัญชี / ชื่อบัญชี)"),
                        cmdRow("/บช หลัก [เลขบัญชี]", "ตั้งบัญชีธนาคารหลักสำหรับรับโอนเงิน"),
                        cmdRow("/ลบ บช [เลขบัญชี]", "ลบบัญชีธนาคารของตัวเอง (มีปุ่มยืนยัน)"),
                        cmdRow("/link หรือ /id", "ดู LINE User ID ของตัวเอง"),
                        cmdRow("/หวย", "เช็คประเภทหวยของกลุ่ม หรือเปลี่ยนหวย (เช่น /หวยไทย, /หวยลาว)"),
                        cmdRow("/โพยปิด หรือ /โพยเปิด", "ปิด/เปิดแสดงผลใบโพยหลังส่งเลข (เฉพาะกลุ่มนี้)"),
                        cmdRow("/โพยย่อ หรือ /โพยเต็ม", "ตั้งค่าใบโพยแสดงเฉพาะผลรวม / หรือแจงทุกรายการ (เฉพาะกลุ่มนี้)"),
                        cmdRow(".. [ข้อความ]", "พิมพ์ .. นำหน้าข้อความเพื่อคุยในกลุ่ม (บอทจะไม่ตอบกลับ)"),
                        cmdRow("/คำสั่ง หรือ /help", "แสดงรายการคำสั่งนี้")
                      ]
                    },
                    "footer": {
                      "type": "box",
                      "layout": "vertical",
                      "backgroundColor": "#1a1a2e",
                      "paddingAll": "md",
                      "contents": [
                        {
                          "type": "text",
                          "text": "💬 พิมพ์ ตัวเลข=ยอด เพื่อส่งโพย เช่น 123=100",
                          "size": "xs",
                          "color": "#888888",
                          "align": "center",
                          "wrap": true
                        }
                      ]
                    }
                  }
                };
                await sendLineReply(replyToken, memberFlexMessage);
              } else {
                // ─── Admin/Manager View: Carousel of 3 bubbles ───

                // ── Bubble 1: คำสั่งทั่วไป ──
                const bubble1 = {
                  "type": "bubble",
                  "size": "mega",
                  "header": {
                    "type": "box",
                    "layout": "vertical",
                    "backgroundColor": "#4A2E80",
                    "paddingAll": "lg",
                    "contents": [
                      { "type": "text", "text": `👑 คำสั่งร้านค้า (1/3)`, "weight": "bold", "size": "lg", "color": "#ffffff" },
                      { "type": "text", "text": `กลุ่มหวย ${lotteryLabel} — คำสั่งทั่วไป`, "size": "xs", "color": "#e1d9f0", "margin": "xs" }
                    ]
                  },
                  "body": {
                    "type": "box",
                    "layout": "vertical",
                    "backgroundColor": "#1a1a2e",
                    "paddingAll": "lg",
                    "contents": [
                      sectionHeader("📊", "รายงาน & สรุป", "none"),
                      cmdRow("/สรุป", "สรุปงวดหวย ยอดรับ ยอดส่ง กำไร และยอดเคลียร์ของสมาชิก"),
                      cmdRow("/สรุป [เลขที่ออก]", "ประกาศผลและสรุปงวด — ลาว/ฮานอย เช่น /สรุป 1234"),
                      cmdRow("/สรุป [รางวัลที่ 1]/[2 ตัวล่าง]", "ประกาศผลหวยไทย เช่น /สรุป 123456/25"),
                      cmdRow("/สรุป [รางวัลที่ 1]/[3 ตัวล่าง]/[2 ตัวล่าง]", "หวยไทยพร้อม 3 ตัวล่าง (สูงสุด 4 ชุด คั่นด้วย ,)\nเช่น /สรุป 123456/124,456,254,784/25"),
                      cmdRow("/สรุป [งวดวันที่]", "ดูสรุปย้อนหลัง เช่น /สรุป 10-6-69"),
                      cmdRow("/สรุป [รหัส]/[งวดวันที่]", "ดูสรุปสมาชิกย้อนหลัง เช่น /สรุป 10039/8-9-69"),
                      cmdRow("/สรุป/[รหัสสมาชิก]", "ดูสรุปรายคน เช่น /สรุป/10048\n(ใช้ได้ทั้งก่อนและหลังออกรางวัล — ดูรหัสจาก /สมาชิก หรือ /คนส่ง)"),
                      cmdRow("/สรุป/[ชื่อสมาชิก]", "ดูสรุปรายคนตามชื่อ เช่น /สรุป/สมชาย"),
                      cmdRow("/ยอดรวม", "รายงานยอดรับรวมแยกตามประเภทเลข"),
                      cmdRow("/ยอดรวม [รหัส]/[งวดวันที่]", "ดูยอดรวมสมาชิกย้อนหลัง เช่น /ยอดรวม 10039/8-9-69"),
                      cmdRow("/ยอดเหลือ", "รายงานยอดถือสู้คงเหลือหลังตีออกแยกตามประเภทเลข"),
                      cmdRow("/ยอดเกิน", "รายงานยอดรับเกินลิมิตอั้นแยกตามประเภทเลข"),
                      cmdRow("/กำไร [หวย] [m/w/เดือน-ปี]", "สรุปกำไร/ขาดทุน (ระบุประเภทหวย หรือช่วงเวลาได้)"),
                      cmdRow("/คนส่ง", "รายงานยอดรับแทงแยกตามสมาชิกแต่ละคน (แสดงรหัสสมาชิก)"),
                      cmdRow("/สมาชิก [ชื่อ/รหัส]", "ค้นหายอดคงเหลือและรหัสสมาชิก"),

                      sectionHeader("📋", "อัตราจ่าย & ค่าอั้น"),
                      cmdRow("/ดูอัตรา [ชื่อ] [ประเภทหวย]", "ดูค่าคอมและอัตราจ่าย เช่น /ดูอัตรา พี่น้ำ ลาว"),
                      cmdRow("/ดูอั้น", "ดูค่าอั้นตามประเภทเลขของงวดปัจจุบัน"),
                      cmdRow("/ดูอั้นเฉพาะ", "ดูเลขอั้น/เลขปิดเจาะจงเฉพาะตัวเลข")
                    ]
                  },
                  "footer": {
                    "type": "box",
                    "layout": "vertical",
                    "backgroundColor": "#1a1a2e",
                    "paddingAll": "sm",
                    "contents": [
                      { "type": "text", "text": "👉 ปัดเพื่อดูคำสั่งเพิ่มเติม", "size": "xs", "color": "#888888", "align": "center" }
                    ]
                  }
                };

                // ── Bubble 2: จัดการงวด & ตีออก ──
                const bubble2 = {
                  "type": "bubble",
                  "size": "mega",
                  "header": {
                    "type": "box",
                    "layout": "vertical",
                    "backgroundColor": "#B45309",
                    "paddingAll": "lg",
                    "contents": [
                      { "type": "text", "text": `⚙️ จัดการ & ตีออก (2/3)`, "weight": "bold", "size": "lg", "color": "#ffffff" },
                      { "type": "text", "text": `กลุ่มหวย ${lotteryLabel} — คำสั่งจัดการ`, "size": "xs", "color": "#fde68a", "margin": "xs" }
                    ]
                  },
                  "body": {
                    "type": "box",
                    "layout": "vertical",
                    "backgroundColor": "#1a1a2e",
                    "paddingAll": "lg",
                    "contents": [
                      sectionHeader("🎰", "จัดการงวดหวย", "none"),
                      cmdRow("/สร้าง [ประเภทหวย]", "สร้างงวดใหม่ เช่น /สร้าง ไทย, /สร้าง ลาว"),
                      cmdRow("/เริ่มขาย", "ประกาศเปิดรับแทงงวดล่าสุดไปยังทุกกลุ่ม"),
                      cmdRow("/ประกาศ [ข้อความ]", "ส่งข้อความประกาศแจ้งข่าวสารไปยังกลุ่มหวยประเภทนี้"),
                      cmdRow("/ปิด", "ปิดรับแทงงวดปัจจุบัน"),
                      cmdRow("/เปิด", "เปิดรับแทงงวดที่ปิดอยู่ (ยังไม่ประกาศผล)"),
                      cmdRow("/แจ้งผล [เลขรางวัล]", "ประกาศผลรางวัลและคำนวณผลได้เสีย"),
                      cmdRow("/ส่งแทน [ชื่อ/รหัส]", "เปิดระบบส่งแทนสมาชิก (พิมพ์ '/ส่งแทน ปิด' เพื่อปิด)"),
                      cmdRow("/โพยปิดหมด หรือ /โพยเปิดหมด", "บังคับ ปิด/เปิด การพ่นใบโพยของทุกกลุ่มที่ผูกกับหวยประเภทนี้"),
                      cmdRow("/โพยปกติ", "ยกเลิกการบังคับระบบใบโพยในหวยประเภทนี้ และเคารพสิทธิ์รายคน"),
                      cmdRow("/โพยปิด [รหัส/ชื่อ] หรือ /โพยเปิด [รหัส/ชื่อ]", "ล็อกปิด/เปิดโพยถาวรเฉพาะบุคคลสำหรับหวยประเภทนี้"),
                      cmdRow("/โพยปกติ [รหัส/ชื่อ]", "ยกเลิกการล็อกรายบุคคลสำหรับหวยประเภทนี้"),
                      cmdRow("/โพย ถูก หรือ /โพยถูก [id]", "ดูโพยที่ถูกรางวัลทั้งหมด หรือเฉพาะสมาชิกที่ระบุ ID"),

                      sectionHeader("💸", "จัดการยอดเกิน / ตีออก"),
                      cmdRow("/ยอดเกิน", "สรุปยอดรับเกินลิมิตอั้นแยกตามประเภทเลข"),
                      cmdRow("/ยอดเหลือ", "สรุปยอดถือสู้คงเหลือหลังตีออกแยกตามประเภทเลข"),
                      cmdRow("/เลขเกิน", "แสดงรายการตัวเลขที่เกินลิมิตอั้น (พิมพ์ 'pdf' เพื่อโหลดไฟล์)"),
                      cmdRow("/เลขเหลือ", "แสดงรายการตัวเลขที่เหลือจากการตีออก (พิมพ์ 'pdf' เพื่อโหลดไฟล์)"),
                      cmdRow("/ตีออก เกิน", "สั่งตีออกยอดเกินอั้นทั้งหมดไปเจ้ามือปลายทาง"),
                      cmdRow("/ตีออก [เลข] [ประเภท] [ยอด]", "ตีออกเจาะจง เช่น /ตีออก 123 บน 100"),
                      cmdRow("/เอาคืน", "แสดงรายการครั้งที่ตีออกที่สามารถเอาคืนได้"),
                      cmdRow("/เอาคืน [ครั้งที่]", "ดึงยอดที่ตีออกกลับคืน เช่น /เอาคืน 3"),

                      sectionHeader("⚙️", "ตั้งค่าอัตราจ่าย & ค่าอั้น"),
                      cmdRow("/ตั้งอัตรา [ชื่อ] [ประเภทหวย]", "ตั้งค่าคอมและอัตราจ่ายสมาชิก"),
                      cmdRow("/ตั้งอั้น", "ตั้งค่าอั้นตามประเภทเลข (หลายแบบ)"),
                      cmdRow("/ตั้งอั้น [ตัวเลข]", "ตั้งค่าอั้นเหมาทุกประเภทเท่ากัน เช่น /ตั้งอั้น 1000"),
                      cmdRow("/ตั้งอั้นเฉพาะ [เลข] [เงื่อนไข]", "ตั้งค่าอั้นเฉพาะเลข (พิมพ์ /help เพื่อดูคู่มือเว็บ)")
                    ]
                  },
                  "footer": {
                    "type": "box",
                    "layout": "vertical",
                    "backgroundColor": "#1a1a2e",
                    "paddingAll": "sm",
                    "contents": [
                      { "type": "text", "text": "👉 ปัดเพื่อดูคำสั่งเพิ่มเติม", "size": "xs", "color": "#888888", "align": "center" }
                    ]
                  }
                };

                // ── Bubble 3: คำสั่งสมาชิก & ผูกกลุ่ม ──
                const bubble3 = {
                  "type": "bubble",
                  "size": "mega",
                  "header": {
                    "type": "box",
                    "layout": "vertical",
                    "backgroundColor": "#1B6B3A",
                    "paddingAll": "lg",
                    "contents": [
                      { "type": "text", "text": `👤 สมาชิก & ผูกกลุ่ม (3/3)`, "weight": "bold", "size": "lg", "color": "#ffffff" },
                      { "type": "text", "text": `กลุ่มหวย ${lotteryLabel} — คำสั่งเสริม`, "size": "xs", "color": "#a7f3d0", "margin": "xs" }
                    ]
                  },
                  "body": {
                    "type": "box",
                    "layout": "vertical",
                    "backgroundColor": "#1a1a2e",
                    "paddingAll": "lg",
                    "contents": [
                      sectionHeader("👤", "คำสั่งที่สมาชิกใช้ได้", "none"),
                      cmdRow("ตัวเลข=ยอดแทง", "ส่งโพยเข้าระบบ เช่น 123=100 หรือ วาง list"),
                      cmdRow("/สรุป (โดยสมาชิก)", "สรุปยอดและรางวัลเฉพาะของตัวเอง"),
                      cmdRow("/ยอดรวม (โดยสมาชิก)", "สรุปยอดแทงทั้งหมดเฉพาะของตัวเอง"),
                      cmdRow("/โพย หรือ /bill", "ดูรายการบิลโพยของตัวเอง"),
                      cmdRow("/ยกเลิก", "ยกเลิกใบโพยล่าสุดของตัวเอง"),
                      cmdRow("/link หรือ /id", "ดู LINE User ID ของตัวเอง"),
                      cmdRow("/หวย", "เช็คประเภทหวยของกลุ่ม หรือเปลี่ยนหวย (เช่น /หวยไทย, /หวยลาว)"),
                      cmdRow("/โพยปิด หรือ /โพยเปิด", "ปิด/เปิดการแสดงใบโพยหลังแทงเลข"),

                      sectionHeader("📩", "ผูกกลุ่ม & ผู้ช่วยคีย์ (แอดมินเท่านั้น)"),
                      cmdRow("/ขอรหัส [ไทย/ลาว/ฮานอย/หุ้น/ยี่กี่]", "ขอรหัสผูกกลุ่มพร้อมเลือกประเภทหวย (แชทส่วนตัว)"),
                      cmdRow("/bind [รหัส]", "ผูกกลุ่ม LINE ด้วยรหัส (ใช้ในกลุ่ม)"),
                      cmdRow("/ผูกผู้ช่วย [รหัสหลัก] [UID/รหัส] [ชื่อ]", "ผูก LINE UID เป็นผู้ช่วยคีย์ของสมาชิก (เช่น /ผูกผู้ช่วย 10050 10099 น้องมด)"),
                      cmdRow("/ยกเลิกผู้ช่วย [UID/ชื่อ]", "ถอดสิทธิ์ผู้ช่วยคีย์ข้อมูล"),
                      cmdRow("/ผู้ช่วย [รหัสหลัก]", "ดูรายชื่อผู้ช่วยคีย์ทั้งหมด หรือเฉพาะสมาชิกที่ระบุ"),
                      cmdRow("/ปิดรับอัตโนมัติ /เปิดรับอัตโนมัติ", "ปิด/เปิดการสร้างบัญชีอัตโนมัติเมื่อมีคนเข้ากลุ่ม"),

                      sectionHeader("❓", "อื่นๆ"),
                      cmdRow(".. [ข้อความ]", "พิมพ์ .. นำหน้าข้อความเพื่อคุยในกลุ่ม (บอทจะไม่ตอบกลับ)"),
                      cmdRow("/คำสั่ง หรือ /help", "แสดงรายการคำสั่งนี้")
                    ]
                  }
                };

                const helpFlexMessage = {
                  "type": "flex",
                  "altText": `💡 คำสั่งบอททั้งหมดสำหรับร้านค้า (${lotteryLabel})`,
                  "contents": {
                    "type": "carousel",
                    "contents": [bubble1, bubble2, bubble3]
                  }
                };
                await sendLineReply(replyToken, helpFlexMessage);
              }
              continue;
            }

            // ─── COMMAND: Y / ยืนยัน ───
            if (text.toLowerCase() === 'y' || text === 'ยืนยัน') {
              if (!permissions.can_transfer) {
                await sendLineReply(replyToken, `❌ คุณไม่มีสิทธิ์ในการสั่งตีออกตัวเลข`);
                continue;
              }

              const { data: activeRound } = await supabase
                .from('lottery_rounds')
                .select('id, round_date')
                .eq('dealer_id', dealerId)
                .eq('lottery_type', groupLink.lottery_type)
                .in('status', ['open', 'closed', 'announced'])
                .is('dealer_deleted_at', null)
        .is('audit_locked_at', null)
                .order('created_at', { ascending: false })
                .limit(1)
                .maybeSingle();

              if (!activeRound) {
                await sendLineReply(replyToken, `❌ ไม่มีงวดที่กำลังเปิดรับแทงสำหรับหวยประเภท ${groupLink.lottery_type.toUpperCase()}`);
                continue;
              }

              const excessItems = await calculateRoundExcess(activeRound.id);
              if (excessItems.length === 0) {
                await sendLineReply(replyToken, `ℹ️ ไม่มียอดเกินลิมิตให้ออกในงวดนี้ค่ะ`);
                continue;
              }

              const result = await performLayoff(dealerId, activeRound.id, groupLink.lottery_type, excessItems);
              if (result.success && result.text) {
                await sendLineReply(replyToken, result.text);
              } else {
                await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาด: ${result.message}`);
              }
              continue;
            }
          }

          // ─── COMMAND 1: /bind ───
        if (text.startsWith('/bind ')) {
          const code = text.replace('/bind ', '').trim().toUpperCase();
          
          // Check binding code in DB
          const { data: groupLink, error: fetchErr } = await supabase
            .from('line_groups')
            .select('*')
            .eq('binding_code', code)
            .single();

          if (fetchErr || !groupLink) {
            await sendLineReply(replyToken, `❌ ไม่พบรหัสผูกกลุ่ม "${code}" หรือรหัสถูกใช้งานไปแล้ว กรุณาตรวจสอบรหัสจากหน้าเว็บดีลเลอร์ของคุณค่ะ`);
            continue;
          }

          // Update group linkage
          const { data: dealerProfile } = await supabase
            .from('profiles')
            .select('full_name')
            .eq('id', groupLink.dealer_id)
            .single();

          const dealerName = dealerProfile?.full_name || 'Dealer';

          // Fetch real group name from LINE summary API
          const fetchedName = await fetchGroupName(groupId);

          const effectiveBindingMode = groupLink.group_binding_mode || 'single_primary';

          const { error: updateErr } = await supabase
            .from('line_groups')
            .update({
              line_group_id: groupId,
              binding_code: null, // Clear the code once bound
              is_active: true,
              group_binding_mode: effectiveBindingMode,
              poy_format: 'full',
              group_name: fetchedName || 'กลุ่มไลน์รับยอด',
              updated_at: new Date().toISOString()
            })
            .eq('id', groupLink.id);

          if (updateErr) {
            await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาดทางเทคนิคในการผูกกลุ่ม กรุณาลองใหม่อีกครั้ง`);
          } else {
            const LOTTERY_DISPLAY_NAMES: Record<string, string> = {
              thai: 'หวยไทย',
              lao: 'หวยลาว',
              hanoi: 'หวยฮานอย',
              stock: 'หวยหุ้น',
              yeekee: 'หวยยี่กี่',
              lao_extra: 'หวยลาวพิเศษ',
              lao_vip: 'หวยลาว VIP',
              other: 'หวยอื่นๆ'
            };
            const lotteryDisplay = LOTTERY_DISPLAY_NAMES[groupLink.lottery_type] || (groupLink.lottery_type ? groupLink.lottery_type.toUpperCase() : 'หวยไทย');

            const singlePrimaryHint = effectiveBindingMode === 'single_primary' && !groupLink.primary_profile_id
              ? `\n\n📌 โหมดกลุ่ม: กลุ่มบัญชีหลักเดียว\nผู้ที่สมัครบัญชีใหม่ด้วยอีเมลคนแรกจะถูกตั้งเป็นบัญชีหลักของกลุ่มอัตโนมัติ (หรือตั้งค่าได้ที่หน้าเว็บแท็บ LINE Bot)`
              : '';

            await sendLineReply(replyToken, `✅ ผูกกลุ่มสำเร็จแล้วค่ะ!✅\n\nเจ้ามือ: ${dealerName}\nประเภทหวย: ${lotteryDisplay}\nรูปแบบใบโพยเริ่มต้น: โพยเต็ม (แสดงรายการเลข)\n\nสมาชิกที่มีสิทธิ์สามารถส่งโพยในกลุ่มนี้ได้ทันทีค่ะ 🎉${singlePrimaryHint}`);
          }
          continue;
        }

        // ─── COMMAND: /ขอรหัส หรือ /ขอรหัสผูกกลุ่ม หรือ /bindcode ───
        const isKhorahasCmd = text.startsWith('/ขอรหัส') || text.startsWith('/ขอรหัสผูกกลุ่ม') || text.toLowerCase().startsWith('/bindcode');
        if (isKhorahasCmd) {
          if (sourceType !== 'user') {
            await sendLineReply(replyToken, `⚠️ เพื่อความปลอดภัย กรุณาพิมพ์คำสั่งนี้ในแชทส่วนตัวกับบอท (1-on-1) เท่านั้นค่ะ`);
            continue;
          }

          // Determine requested lottery type and base command
          let requestedLotteryType = 'thai';
          let baseCmd = '/ขอรหัส';

          const parts = text.trim().split(/\s+/);
          const firstWord = parts[0].toLowerCase();

          if (firstWord.startsWith('/ขอรหัสไทย') || firstWord.startsWith('/ขอรหัสผูกกลุ่มไทย')) {
            requestedLotteryType = 'thai';
            baseCmd = '/ขอรหัสไทย';
          } else if (firstWord.startsWith('/ขอรหัสลาว') || firstWord.startsWith('/ขอรหัสผูกกลุ่มลาว')) {
            requestedLotteryType = 'lao';
            baseCmd = '/ขอรหัสลาว';
          } else if (firstWord.startsWith('/ขอรหัสฮานอย') || firstWord.startsWith('/ขอรหัสผูกกลุ่มฮานอย')) {
            requestedLotteryType = 'hanoi';
            baseCmd = '/ขอรหัสฮานอย';
          } else if (firstWord.startsWith('/ขอรหัสหุ้น') || firstWord.startsWith('/ขอรหัสผูกกลุ่มหุ้น')) {
            requestedLotteryType = 'stock';
            baseCmd = '/ขอรหัสหุ้น';
          } else if (firstWord.startsWith('/ขอรหัสยี่กี่') || firstWord.startsWith('/ขอรหัสยี่กี') || firstWord.startsWith('/ขอรหัสผูกกลุ่มยี่กี่') || firstWord.startsWith('/ขอรหัสผูกกลุ่มยี่กี')) {
            requestedLotteryType = 'yeekee';
            baseCmd = '/ขอรหัสยี่กี่';
          } else {
            // Check if lottery type was specified as a separate argument (e.g. /ขอรหัส ลาว, /bindcode lao)
            if (parts.length > 1) {
              const parsedType = parseLotteryType(parts[1]);
              if (parsedType) {
                requestedLotteryType = parsedType;
                if (parsedType === 'lao') baseCmd = '/ขอรหัสลาว';
                else if (parsedType === 'hanoi') baseCmd = '/ขอรหัสฮานอย';
                else if (parsedType === 'stock') baseCmd = '/ขอรหัสหุ้น';
                else if (parsedType === 'yeekee') baseCmd = '/ขอรหัสยี่กี่';
                else baseCmd = '/ขอรหัสไทย';
              }
            }
          }

          // 1. Get all dealer IDs this user is authorized to manage
          // Check own dealer profile
          const { data: ownDealer } = await supabase
            .from('profiles')
            .select('id, full_name')
            .eq('line_user_id', userId)
            .eq('role', 'dealer')
            .eq('is_active', true)
            .maybeSingle();

          // Check managed dealer profiles
          const { data: managedManagers } = await supabase
            .from('line_managers')
            .select('dealer_id')
            .eq('line_user_id', userId)
            .eq('role', 'admin')
            .eq('is_active', true);

          const dealerIds = (managedManagers || []).map(m => m.dealer_id).filter(Boolean);
          if (ownDealer) {
            dealerIds.push(ownDealer.id);
          }

          const uniqueDealerIds = [...new Set(dealerIds)];

          if (uniqueDealerIds.length === 0) {
            await sendLineReply(replyToken, `❌ ขออภัยค่ะ คำสั่งนี้สามารถใช้งานได้เฉพาะบัญชีดีลเลอร์ แอดมิน หรือผู้ช่วยแอดมินกลุ่มของดีลเลอร์เท่านั้นค่ะ\n(กรุณานำ User ID ที่ได้จากคำสั่ง /link ไปกรอกเชื่อมต่อในระบบ หรือแจ้งเจ้ามือเพื่อเพิ่มชื่อท่านในบทบาทแอดมินของบอทนะคะ)`);
            continue;
          }

          // 2. Fetch the dealer profiles to get their names
          const { data: dealerProfiles } = await supabase
            .from('profiles')
            .select('id, full_name')
            .in('id', uniqueDealerIds)
            .eq('is_active', true);

          if (!dealerProfiles || dealerProfiles.length === 0) {
            await sendLineReply(replyToken, `❌ ไม่พบข้อมูลร้านค้าที่เชื่อมโยงกับบัญชีของท่านในขณะนี้ค่ะ`);
            continue;
          }

          // Parse dealer ID argument if any (excluding lottery type argument)
          let targetDealerId: string | null = null;
          const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
          const remainingArgs = parts.slice(1).filter(arg => !parseLotteryType(arg));

          if (remainingArgs.length > 0) {
            const potentialUuid = remainingArgs[0].trim();
            if (uuidRegex.test(potentialUuid)) {
              if (uniqueDealerIds.includes(potentialUuid)) {
                targetDealerId = potentialUuid;
              } else {
                await sendLineReply(replyToken, `❌ คุณไม่มีสิทธิ์ในการขอรหัสผูกกลุ่มสำหรับร้านค้านี้ค่ะ`);
                continue;
              }
            } else {
              await sendLineReply(replyToken, `❌ รูปแบบรหัสร้านค้าไม่ถูกต้อง กรุณาเลือกจากปุ่มเมนูค่ะ`);
              continue;
            }
          }

          if (!targetDealerId) {
            if (dealerProfiles.length === 1) {
              targetDealerId = dealerProfiles[0].id;
            } else {
              // Present Quick Reply buttons
              const quickReplyItems = dealerProfiles.map(dp => {
                const shopName = dp.full_name || 'ดีลเลอร์';
                return {
                  type: "action",
                  action: {
                    type: "message",
                    label: shopName.substring(0, 20), // LINE label limit: 20 chars
                    text: `${baseCmd} ${dp.id}`
                  }
                };
              });

              const quickReplyMessage = {
                type: "text",
                text: `💡 ท่านเป็นผู้ดูแลของร้านค้าหลายแห่ง กรุณาเลือกกดปุ่มด้านล่างเพื่อขอรหัสสำหรับร้านค้าที่ต้องการค่ะ:`,
                quickReply: {
                  items: quickReplyItems.slice(0, 13) // LINE max items: 13
                }
              };

              await sendLineReply(replyToken, quickReplyMessage);
              continue;
            }
          }

          // Check if there is already an active pending code
          const { data: pendingCode, error: pendingErr } = await supabase
            .from('line_groups')
            .select('*')
            .eq('dealer_id', targetDealerId)
            .is('is_active', false)
            .not('binding_code', 'is', null)
            .maybeSingle();

          if (pendingCode) {
            // Update pending code to the newly requested lottery type if different
            if (pendingCode.lottery_type !== requestedLotteryType) {
              await supabase
                .from('line_groups')
                .update({ lottery_type: requestedLotteryType, updated_at: new Date().toISOString() })
                .eq('id', pendingCode.id);
            }

            await sendLineReply(replyToken, [
              `คุณมีรหัสผูกกลุ่มที่ยังไม่ได้ใช้งานอยู่แล้วค่ะ\n\nกรุณาคัดลอกรหัสและคำสั่งด้านล่าง ไปพิมพ์ในกลุ่ม LINE ที่ต้องการผูกกลุ่มแชทเข้ากับระบบค่ะ 🤖\n\n*(หากต้องการรหัสใหม่ กรุณากดลบรหัสเดิมผ่านระบบหลังบ้านบนหน้าเว็บดีลเลอร์ก่อนนะคะ)*`,
              `/bind ${pendingCode.binding_code}`
            ]);
            continue;
          }

          // Generate a random 6-digit alphanumeric code: BG-XXXXXX
          const code = 'BG-' + Math.random().toString(36).substring(2, 8).toUpperCase();

          const { error: insertErr } = await supabase
            .from('line_groups')
            .insert({
              line_group_id: 'pending-' + code,
              dealer_id: targetDealerId,
              lottery_type: requestedLotteryType,
              group_binding_mode: 'single_primary',
              poy_format: 'full',
              binding_code: code,
              is_active: false
            });

          if (insertErr) {
            console.error('Error inserting pending binding code from LINE Bot:', insertErr);
            await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาดทางเทคนิคในการสร้างรหัสผูกกลุ่ม กรุณาลองใหม่อีกครั้ง`);
          } else {
            await sendLineReply(replyToken, [
              `✅ สร้างรหัสผูกกลุ่มใหม่สำเร็จแล้วค่ะ!✅\n\nกรุณาคัดลอกรหัสและคำสั่งด้านล่าง ไปพิมพ์ในกลุ่ม LINE ที่ต้องการผูกกลุ่มแชทเข้ากับระบบค่ะ 🤖`,
              `/bind ${code}`
            ]);
          }
          continue;
        }

        // ─── COMMAND 2: /link หรือ /id หรือ /myid ───
        if (text === '/link' || text === '/id' || text === '/myid') {
          if (groupLink && groupLink.member_permissions?.link === false) {
            const { data: senderProfile } = await supabase
              .from('profiles')
              .select('id, role')
              .eq('line_user_id', userId)
              .maybeSingle();
            const targetDealerId = groupLink.dealer_id;
            const isStaffSender = senderProfile?.id === targetDealerId || senderProfile?.role === 'superadmin' || senderProfile?.role === 'admin';
            let isManagerSender = false;
            if (!isStaffSender && targetDealerId) {
              const { data: mgr } = await supabase
                .from('line_managers')
                .select('id')
                .eq('dealer_id', targetDealerId)
                .eq('line_user_id', userId)
                .eq('is_active', true)
                .maybeSingle();
              isManagerSender = !!mgr;
            }
            if (!isStaffSender && !isManagerSender) {
              await sendLineReply(replyToken, `❌ ดีลเลอร์ปิดการใช้งานคำสั่งนี้สำหรับสมาชิกในกลุ่มนี้`);
              continue;
            }
          }

          await sendLineReply(replyToken, [
            `${userId}`,
            `รหัส LINE User ID ของคุณคือข้อความด้านบนค่ะ\n(รหัสย่อ 4 ตัวท้าย: ${userId.slice(-4)})\n\nกรุณาคัดลอกรหัสในข้อความแรกเพื่อนำไปเชื่อมต่อบัญชีหรือตั้งค่าสิทธิ์ผู้จัดการบนหน้าเว็บค่ะ 🤖`
          ]);
          continue;
        }

        // ─── COMMAND 3: /bal หรือ /credit ───
        if (text === '/bal' || text === '/credit' || text === '/ยอดเงิน') {
          if (groupLink && groupLink.member_permissions?.link === false) {
            const { data: senderProfile } = await supabase
              .from('profiles')
              .select('id, role')
              .eq('line_user_id', userId)
              .maybeSingle();
            const targetDealerId = groupLink.dealer_id;
            const isStaffSender = senderProfile?.id === targetDealerId || senderProfile?.role === 'superadmin' || senderProfile?.role === 'admin';
            let isManagerSender = false;
            if (!isStaffSender && targetDealerId) {
              const { data: mgr } = await supabase
                .from('line_managers')
                .select('id')
                .eq('dealer_id', targetDealerId)
                .eq('line_user_id', userId)
                .eq('is_active', true)
                .maybeSingle();
              isManagerSender = !!mgr;
            }
            if (!isStaffSender && !isManagerSender) {
              await sendLineReply(replyToken, `❌ ดีลเลอร์ปิดการใช้งานคำสั่งนี้สำหรับสมาชิกในกลุ่มนี้`);
              continue;
            }
          }

          const { data: profile } = await supabase
            .from('profiles')
            .select('id, full_name')
            .eq('line_user_id', userId)
            .single();

          if (!profile) {
            await sendLineReply(replyToken, `คุณยังไม่ได้เชื่อมต่อบัญชี LINE เข้ากับระบบค่ะ\n(พิมพ์ /link เพื่อคัดลอก User ID สำหรับใช้ผูกบัญชี)`);
            continue;
          }

          // Fetch active memberships
          const { data: memberships } = await supabase
            .from('user_dealer_memberships')
            .select(`
              status,
              profiles!user_dealer_memberships_dealer_id_fkey (
                full_name
              )
            `)
            .eq('user_id', profile.id)
            .eq('status', 'active');

          if (!memberships || memberships.length === 0) {
            await sendLineReply(replyToken, `คุณ ${profile.full_name} เชื่อมต่อบัญชีแล้ว แต่ไม่มีเจ้ามือที่อนุมัติสถานะการซื้อขายในขณะนี้ค่ะ`);
          } else {
            const dealersStr = memberships.map((m: any) => `- ${m.profiles?.full_name || 'Dealer'}`).join('\n');
            await sendLineReply(replyToken, `สวัสดีค่ะ คุณ ${profile.full_name} 😊\n\nสถานะการเชื่อมต่อบัญชี: อนุมัติสำเร็จ\n\nเจ้ามือของคุณที่พร้อมส่งโพย:\n${dealersStr}`);
          }
          continue;
        }

        // ─── COMMAND 4: /ยกเลิก หรือ /cancel ───
        if (text.startsWith('/cancel') || text.startsWith('/ยกเลิก')) {
          if (groupLink && groupLink.member_permissions?.cancel === false) {
            const { data: senderProfile } = await supabase
              .from('profiles')
              .select('id, role')
              .eq('line_user_id', userId)
              .maybeSingle();
            const targetDealerId = groupLink.dealer_id;
            const isStaffSender = senderProfile?.id === targetDealerId || senderProfile?.role === 'superadmin' || senderProfile?.role === 'admin';
            let isManagerSender = false;
            if (!isStaffSender && targetDealerId) {
              const { data: mgr } = await supabase
                .from('line_managers')
                .select('id')
                .eq('dealer_id', targetDealerId)
                .eq('line_user_id', userId)
                .eq('is_active', true)
                .maybeSingle();
              isManagerSender = !!mgr;
            }
            if (!isStaffSender && !isManagerSender) {
              await sendLineReply(replyToken, `❌ ดีลเลอร์ปิดการใช้งานยกเลิกใบโพยสำหรับสมาชิกในกลุ่มนี้`);
              continue;
            }
          }

          let cancelCode = '';
          if (text.startsWith('/cancel')) {
            cancelCode = text.substring('/cancel'.length).trim().toUpperCase();
          } else if (text.startsWith('/ยกเลิก')) {
            cancelCode = text.substring('/ยกเลิก'.length).trim().toUpperCase();
          }

          if (!cancelCode) {
            await sendLineReply(replyToken, `❌ กรุณาระบุเลขใบโพยที่ต้องการยกเลิก\n(เช่น /ยกเลิก 829471)`);
            continue;
          }

          // 1. Find the active submissions with this bill_id
          const { data: subs, error: fetchErr } = await supabase
            .from('submissions')
            .select('id, user_id, amount, round_id, submitted_by_line_user_id, created_at')
            .eq('bill_id', cancelCode)
            .eq('is_deleted', false);

          if (fetchErr || !subs || subs.length === 0) {
            await sendLineReply(replyToken, `❌ ไม่พบใบโพยหมายเลข "${cancelCode}" หรือใบโพยนี้ถูกยกเลิกไปแล้ว`);
            continue;
          }

          const submissionUserId = subs[0].user_id;
          const billSubmittedByLineUid = subs[0].submitted_by_line_user_id || null;
          const targetRoundId = subs[0].round_id;
          const billEarliestCreatedAt = subs.reduce((min: string | null, s: any) => {
            if (!s?.created_at) return min;
            if (!min) return s.created_at;
            return new Date(s.created_at).getTime() < new Date(min).getTime() ? s.created_at : min;
          }, null);

          // Fetch round details for dealer lookup & cancel time window validation
          const { data: roundData } = await supabase
            .from('lottery_rounds')
            .select('dealer_id, status, close_time, delete_after_submit_minutes, delete_before_minutes')
            .eq('id', targetRoundId)
            .maybeSingle();

          const targetDealerId = roundData?.dealer_id;

          // 2. Identify the sender's profile, manager role, and assistant mapping (legacy + per-group)
          const [senderProfileRes, managerRes, cancelAssistantRes, groupAssistantCancelRes] = await Promise.all([
            supabase
              .from('profiles')
              .select('id, role')
              .eq('line_user_id', userId)
              .maybeSingle(),
            targetDealerId
              ? supabase
                  .from('line_managers')
                  .select('id')
                  .eq('dealer_id', targetDealerId)
                  .eq('line_user_id', userId)
                  .eq('is_active', true)
                  .maybeSingle()
              : Promise.resolve({ data: null }),
            targetDealerId
              ? supabase
                  .from('member_line_assistants')
                  .select('id, profile_id')
                  .eq('dealer_id', targetDealerId)
                  .eq('line_user_id', userId)
                  .eq('is_active', true)
                  .maybeSingle()
              : Promise.resolve({ data: null }),
            groupLink && isSinglePrimaryGroup(groupLink) && groupLink.primary_profile_id === submissionUserId
              ? supabase
                  .from('line_group_assistants')
                  .select('id, is_active')
                  .eq('line_group_id', groupId)
                  .eq('line_user_id', userId)
                  .maybeSingle()
              : Promise.resolve({ data: null })
          ]);

          const senderProfile = senderProfileRes.data;
          const isMainOwner = Boolean(senderProfile && senderProfile.id === submissionUserId);
          const isStaffOrManager = Boolean(
            (senderProfile && (senderProfile.id === targetDealerId || senderProfile.role === 'superadmin' || senderProfile.role === 'admin')) ||
            managerRes.data
          );
          const isPerGroupMatchingAssistant = Boolean(
            groupLink &&
            isSinglePrimaryGroup(groupLink) &&
            groupLink.primary_profile_id === submissionUserId &&
            groupAssistantCancelRes.data?.is_active !== false
          );
          const isMatchingAssistant = Boolean(
            (cancelAssistantRes.data && cancelAssistantRes.data.profile_id === submissionUserId) ||
            isPerGroupMatchingAssistant
          );

          const isAuthorized = canAssistantCancelBill({
            isMainOwner,
            isStaffOrManager,
            isAssistant: isMatchingAssistant,
            senderLineUserId: userId,
            billSubmittedByLineUserId: billSubmittedByLineUid
          });

          if (!isAuthorized) {
            if (isMatchingAssistant) {
              await sendLineReply(replyToken, `❌ คุณสามารถยกเลิกได้เฉพาะใบโพยที่คุณเป็นผู้คีย์เองเท่านั้นค่ะ`);
            } else {
              await sendLineReply(replyToken, `❌ คุณไม่มีสิทธิ์ในการยกเลิกใบโพยนี้ (เฉพาะผู้ส่งโพยเอง หรือผู้จัดการ/เจ้ามือของกลุ่มเท่านั้น)`);
            }
            continue;
          }

          // Enforce BOTH cancel time conditions for members & assistants (Staff/Managers retain override)
          if (!isStaffOrManager) {
            const cancelEligibility = evaluateBillCancelEligibility({
              round: roundData,
              billCreatedAt: billEarliestCreatedAt,
            });
            if (!cancelEligibility.allowed) {
              await sendLineReply(
                replyToken,
                formatCancelDeniedMessage({
                  billCode: cancelCode,
                  actionLabel: 'ยกเลิกใบโพย',
                  eligibility: cancelEligibility,
                })
              );
              continue;
            }
          }

          // 3. Soft-delete the submissions
          const timestamp = new Date().toISOString();
          const { error: updateErr } = await supabase
            .from('submissions')
            .update({
              is_deleted: true,
              deleted_at: timestamp
            })
            .eq('bill_id', cancelCode);

          if (updateErr) {
            console.error("Failed to cancel bill:", updateErr);
            await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาดทางเทคนิคในการยกเลิกใบโพย`);
          } else {
            // Trigger Credit pending calculation update in background
            if (targetDealerId) {
              updatePendingDeduction(targetDealerId).catch(err => {
                console.error("Failed updating credit pending:", err);
              });
            }

            const totalCancelled = subs.reduce((sum, s) => sum + Number(s.amount || 0), 0);
            await sendLineReply(replyToken, `✅ ยกเลิกใบโพยหมายเลข "${cancelCode}" สำเร็จเรียบร้อยแล้วค่ะ!\n(ยอดเดิมที่ถูกยกเลิก: ฿${totalCancelled.toLocaleString('th-TH')})`);
          }
          continue;
        }

        // ─── COMMAND 4.5: จัดการการแสดงผลโพย ───
        const isPoySettingsCmd = 
          normText === '/โพยย่อ' || normText === '/โพยเต็ม' || 
          normText === '/โพยปิด' || normText === '/โพยเปิด';

        if (isPoySettingsCmd) {
          try {
            if (!groupLink) {
              await sendLineReply(replyToken, `❌ คำสั่งนี้สามารถใช้งานได้เฉพาะในกลุ่มแชทเท่านั้นค่ะ`);
              continue;
            }

            const dealerId = activeDealerId;
            if (!dealerId) {
              await sendLineReply(replyToken, `❌ ไม่พบข้อมูลเจ้ามือสำหรับกลุ่มแชทนี้`);
              continue;
            }

            // Identify sender's profile and manager status
            const { data: senderProfile } = await supabase
              .from('profiles')
              .select('id, role')
              .eq('line_user_id', userId)
              .eq('is_active', true)
              .maybeSingle();

            const { data: managerRecord } = await supabase
              .from('line_managers')
              .select('id, role')
              .eq('dealer_id', dealerId)
              .eq('line_user_id', userId)
              .eq('is_active', true)
              .maybeSingle();

            const isStaff = senderProfile?.role === 'dealer' || senderProfile?.role === 'superadmin' || senderProfile?.role === 'admin';
            const isAdminOrDealer = isStaff || (managerRecord && managerRecord.role === 'admin');

            const currentDealerPoy = groupLink.dealer_poy_display || 'normal';
            const currentPoyDisplay = groupLink.poy_display || 'open';

            if (normText === '/โพยปิด' || normText === '/โพยเปิด') {
              if (!isAdminOrDealer) {
                if (currentDealerPoy === 'force_close') {
                  await sendLineReply(replyToken, `❌ ขออภัยค่ะ ขณะนี้เจ้ามือได้ทำการปิดการแสดงผลโพยในระบบหลักทุกกลุ่มชั่วคราว สมาชิกไม่สามารถเปลี่ยนสถานะได้ค่ะ`);
                  continue;
                }

                if (normText === '/โพยเปิด') {
                  if (currentPoyDisplay === 'close') {
                    const { error: updateErr } = await supabase
                      .from('line_groups')
                      .update({ poy_display: 'open' })
                      .eq('line_group_id', groupId);

                    if (updateErr) throw updateErr;
                    groupLink.poy_display = 'open';
                    await sendLineReply(replyToken, `✅ เปิดการแสดงผลใบโพยสำหรับกลุ่มนี้เรียบร้อยแล้วค่ะ!`);
                  } else {
                    await sendLineReply(replyToken, `💡 ระบบแสดงใบโพยของกลุ่มนี้เปิดใช้งานอยู่แล้วค่ะ`);
                  }
                } else { // /โพยปิด
                  const { error: updateErr } = await supabase
                    .from('line_groups')
                    .update({ poy_display: 'close' })
                    .eq('line_group_id', groupId);

                  if (updateErr) throw updateErr;
                  groupLink.poy_display = 'close';
                  await sendLineReply(replyToken, `✅ ปิดการแสดงผลใบโพยสำหรับกลุ่มนี้เรียบร้อยแล้วค่ะ!`);
                }
              } else {
                // Admin or authorized staff can toggle immediately
                const targetDisplay = normText === '/โพยเปิด' ? 'open' : 'close';
                const { error: updateErr } = await supabase
                  .from('line_groups')
                  .update({ poy_display: targetDisplay })
                  .eq('line_group_id', groupId);

                if (updateErr) throw updateErr;
                groupLink.poy_display = targetDisplay;
                const label = targetDisplay === 'open' ? 'เปิด' : 'ปิด';
                await sendLineReply(replyToken, `✅ ${label}การแสดงผลใบโพยสำหรับกลุ่มนี้เรียบร้อยแล้วค่ะ!`);
              }
            } else { // /โพยเต็ม or /โพยย่อ
              const targetFormat = normText === '/โพยเต็ม' ? 'full' : 'short';
              const { error: updateErr } = await supabase
                .from('line_groups')
                .update({ poy_format: targetFormat })
                .eq('line_group_id', groupId);

              if (updateErr) throw updateErr;
              groupLink.poy_format = targetFormat;
              const formatLabel = targetFormat === 'full' ? 'แบบเต็ม' : 'แบบย่อ';
              await sendLineReply(replyToken, `✅ ตั้งค่ารูปแบบใบโพยในกลุ่มนี้เป็น "${formatLabel}" เรียบร้อยแล้วค่ะ!`);
            }
          } catch (err: any) {
            console.error("Error setting poy display mode:", err);
            await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาดในการทำรายการ: ${err.message}`);
          }
          continue;
        }

        // ─── HELPERS FOR LIMITS AND RATES ───
        const mapThaiToLotteryType = (word: string): string | null => {
          const w = word.trim().toLowerCase();
          if (/^(ไทย|thai)$/.test(w)) return 'thai';
          if (/^(ลาว|lao)$/.test(w)) return 'lao';
          if (/^(ฮานอย|hanoi)$/.test(w)) return 'hanoi';
          if (/^(หุ้น|stock)$/.test(w)) return 'stock';
          if (/^(ยี่กี|yeekee)$/.test(w)) return 'yeekee';
          return null;
        };

        const mapThaiToBetType = (thaiWord: string, isLaoOrHanoi: boolean): string | null => {
          const w = thaiWord.trim().replace(/\s+/g, '');
          if (/^(ลอยบน|วิ่งบน|วิ่ง)$/.test(w)) return 'run_top';
          if (/^(ลอยล่าง|วิ่งล่าง)$/.test(w)) return 'run_bottom';
          if (/^(ปักบน)$/.test(w)) return 'pak_top';
          if (/^(ปักล่าง)$/.test(w)) return 'pak_bottom';
          if (/^(2ตัวบน|2บน|บน2)$/.test(w)) return '2_top';
          if (/^(2ตัวหน้า|2หน้า)$/.test(w)) return '2_front';
          if (/^(2ตัวถ่าง|2ถ่าง)$/.test(w)) return '2_center';
          if (/^(2ตัวลอย|2ลอย)$/.test(w)) return '2_run';
          if (/^(2ตัวล่าง|2ล่าง|ล่าง2)$/.test(w)) return '2_bottom';
          if (/^(3ตัวบน|3บน|3ตัวตรง|3ตรง|ตรง)$/.test(w)) {
            return isLaoOrHanoi ? '3_straight' : '3_top';
          }
          if (/^(3ตัวโต๊ด|3โต๊ด|โต๊ด|โตด)$/.test(w)) {
            return isLaoOrHanoi ? '3_tod_single' : '3_tod';
          }
          if (/^(3ตัวล่าง|3ล่าง)$/.test(w)) return '3_bottom';
          if (/^(4ตัวลอย|4ลอย)$/.test(w)) return '4_float';
          if (/^(5ตัวลอย|5ลอย)$/.test(w)) return '5_float';
          if (/^(4ตัวชุด|4ชุด)$/.test(w)) return '4_set';
          return null;
        };

        const getBetTypeThaiLabel = (betType: string, isLaoOrHanoi: boolean): string => {
          const LABELS: Record<string, string> = {
            'run_top': 'ลอยบน (วิ่งบน)',
            'run_bottom': 'ลอยล่าง (วิ่งล่าง)',
            'pak_top': 'ปักบน',
            'pak_bottom': 'ปักล่าง',
            '2_top': '2 ตัวบน',
            '2_front': '2 ตัวหน้า',
            '2_center': '2 ตัวถ่าง',
            '2_spread': '2 ตัวถ่าง',
            '2_tang': '2 ตัวถ่าง',
            '2_run': '2 ตัวลอย',
            '2_bottom': '2 ตัวล่าง',
            '3_top': '3 ตัวบน (ตรง)',
            '3_straight': '3 ตัวตรง',
            '3_tod': '3 ตัวโต๊ด',
            '3_tod_single': '3 ตัวโต๊ด',
            '3_bottom': '3 ตัวล่าง',
            '4_float': '4 ตัวลอย',
            '5_float': '5 ตัวลอย',
            '4_set': '4 ตัวชุด'
          };
          return LABELS[betType] || betType;
        };

        const getDefaultSettingsObject = (lotteryType: string): any => {
          const defaults: Record<string, any> = {
            thai: {
              bonusEnabled: false,
              returnExcessOnOverflow: false,
              'run_top': { commission: 10, payout: 3, bonus: 0 },
              'run_bottom': { commission: 10, payout: 4, bonus: 0 },
              'pak_top': { commission: 15, payout: 8, bonus: 0 },
              'pak_bottom': { commission: 15, payout: 6, bonus: 0 },
              '2_top': { commission: 15, payout: 65, bonus: 0 },
              '2_front': { commission: 15, payout: 65, bonus: 0 },
              '2_center': { commission: 15, payout: 65, bonus: 0 },
              '2_run': { commission: 15, payout: 10, bonus: 0 },
              '2_bottom': { commission: 15, payout: 65, bonus: 0 },
              '3_top': { commission: 30, payout: 550, bonus: 0 },
              '3_tod': { commission: 15, payout: 100, bonus: 0 },
              '3_bottom': { commission: 15, payout: 135, bonus: 0 },
              '4_float': { commission: 15, payout: 20, bonus: 0 },
              '5_float': { commission: 15, payout: 10, bonus: 0 }
            },
            lao: {
              bonusEnabled: false,
              returnExcessOnOverflow: false,
              '4_set': {
                commission: 25,
                setPrice: 120,
                isSet: true,
                prizes: {
                  '4_straight_set': 100000,
                  '4_tod_set': 4000,
                  '3_straight_set': 30000,
                  '3_tod_set': 3000,
                  '2_front_set': 1000,
                  '2_back_set': 1000
                }
              },
              'run_top': { commission: 10, payout: 3, bonus: 0 },
              'run_bottom': { commission: 10, payout: 4, bonus: 0 },
              'pak_top': { commission: 20, payout: 8, bonus: 0 },
              'pak_bottom': { commission: 20, payout: 6, bonus: 0 },
              '2_top': { commission: 20, payout: 70, bonus: 0 },
              '2_front': { commission: 20, payout: 70, bonus: 0 },
              '2_center': { commission: 20, payout: 70, bonus: 0 },
              '2_run': { commission: 20, payout: 10, bonus: 0 },
              '2_bottom': { commission: 20, payout: 70, bonus: 0 },
              '3_straight': { commission: 20, payout: 550, bonus: 0 },
              '3_tod_single': { commission: 20, payout: 100, bonus: 0 },
              '4_float': { commission: 20, payout: 20, bonus: 0 },
              '5_float': { commission: 20, payout: 10, bonus: 0 }
            },
            hanoi: {
              bonusEnabled: false,
              returnExcessOnOverflow: false,
              '4_set': {
                commission: 25,
                setPrice: 120,
                isSet: true,
                prizes: {
                  '4_straight_set': 100000,
                  '4_tod_set': 4000,
                  '3_straight_set': 30000,
                  '3_tod_set': 3000,
                  '2_front_set': 1000,
                  '2_back_set': 1000
                }
              },
              'run_top': { commission: 10, payout: 3, bonus: 0 },
              'run_bottom': { commission: 10, payout: 4, bonus: 0 },
              'pak_top': { commission: 20, payout: 8, bonus: 0 },
              'pak_bottom': { commission: 20, payout: 6, bonus: 0 },
              '2_top': { commission: 20, payout: 70, bonus: 0 },
              '2_front': { commission: 20, payout: 70, bonus: 0 },
              '2_center': { commission: 20, payout: 70, bonus: 0 },
              '2_run': { commission: 20, payout: 10, bonus: 0 },
              '2_bottom': { commission: 20, payout: 70, bonus: 0 },
              '3_straight': { commission: 20, payout: 550, bonus: 0 },
              '3_tod_single': { commission: 20, payout: 100, bonus: 0 },
              '4_float': { commission: 20, payout: 20, bonus: 0 },
              '5_float': { commission: 20, payout: 10, bonus: 0 }
            },
            stock: {
              bonusEnabled: false,
              returnExcessOnOverflow: false,
              '2_top': { commission: 15, payout: 65, bonus: 0 },
              '2_bottom': { commission: 15, payout: 65, bonus: 0 }
            }
          };
          return defaults[lotteryType] || defaults['thai'];
        };

        // ─── COMMAND: /ดูอั้นเฉพาะ หรือ /ดูอั้นเฉพาะเลข ───
        if (text === '/ดูอั้นเฉพาะ' || text === '/ดูอั้นเฉพาะเลข') {
          // 1. Group check
          if (!groupLink) {
            await sendLineReply(replyToken, `❌ กลุ่มนี้ยังไม่ได้ผูกกับเจ้ามือ ไม่สามารถเรียกดูข้อมูลยอดอั้นเฉพาะเลขได้`);
            continue;
          }
          const listDealerId = groupLink.dealer_id;
          const listLotteryType = groupLink.lottery_type;

          // 2. Sender profile check
          const { data: senderProfile } = await supabase
            .from('profiles')
            .select('id, role')
            .eq('line_user_id', userId)
            .eq('is_active', true)
            .maybeSingle();

          if (!senderProfile) {
            await sendLineReply(replyToken, [
              `❌ คุณยังไม่ได้เชื่อมบัญชี LINE ของคุณกับระบบ Big Lotto`,
              userId
            ]);
            continue;
          }

          // Check if sender has authority
          const targetDealerId = listDealerId;
          const isStaffSender = senderProfile?.id === targetDealerId || senderProfile?.role === 'superadmin' || senderProfile?.role === 'admin';
          let isManagerSender = false;
          if (!isStaffSender && targetDealerId) {
            const { data: mgr } = await supabase
              .from('line_managers')
              .select('id')
              .eq('dealer_id', targetDealerId)
              .eq('line_user_id', userId)
              .eq('is_active', true)
              .maybeSingle();
            isManagerSender = !!mgr;
          }
          const isAuthorized = isStaffSender || isManagerSender;

          if (!isAuthorized) {
            await sendLineReply(replyToken, `❌ ขออภัยค่ะ เฉพาะเจ้ามือหรือผู้จัดการกลุ่มเท่านั้นที่มีสิทธิ์ตรวจสอบยอดอั้นเฉพาะเลขได้`);
            continue;
          }
          if (!isPrivateChat && !groupLink.is_admin_group) {
            await sendLineReply(replyToken, ADMIN_GROUP_ONLY_MESSAGE);
            continue;
          }

          // Find the active round
          const { data: targetRounds } = await supabase
            .from('lottery_rounds')
            .select('*')
            .eq('dealer_id', listDealerId)
            .eq('lottery_type', listLotteryType)
            .in('status', ['open', 'closed'])
            .is('dealer_deleted_at', null)
        .is('audit_locked_at', null)
            .order('close_time', { ascending: false })
            .limit(1);

          const activeRound = targetRounds?.[0];
          if (!activeRound) {
            await sendLineReply(replyToken, `❌ หวยประเภท ${listLotteryType.toUpperCase()} ในขณะนี้ยังไม่มีงวดที่เปิดรับแทงค่ะ`);
            continue;
          }

          // Fetch specific number limits for this round
          const { data: numberLimits, error: nlErr } = await supabase
            .from('number_limits')
            .select('*')
            .eq('round_id', activeRound.id)
            .eq('is_active', true)
            .order('numbers', { ascending: true });

          if (nlErr) {
            await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาดในการดึงข้อมูลเลขอั้นเฉพาะเลข`);
            continue;
          }

          const lotteryNameThai = {
            thai: 'หวยไทย',
            lao: 'หวยลาว',
            hanoi: 'หวยฮานอย',
            stock: 'หวยหุ้น',
            yeekee: 'หวยยี่กี'
          }[listLotteryType] || listLotteryType.toUpperCase();

          const roundDateStr = getRoundDisplayDate(activeRound, false);
          let out = `📋 รายการตั้งอั้นเฉพาะเลข ${lotteryNameThai}\n`;
          out += `งวดวันที่: ${roundDateStr}\n`;
          out += `----------------------\n`;

          if (!numberLimits || numberLimits.length === 0) {
            out += `ℹ️ ยังไม่มีการตั้งอั้นเฉพาะเลขในงวดนี้ค่ะ\n`;
          } else {
            const setPrice = activeRound.set_prices?.['4_top'] || 120;
            // Group specific limits by number & limit type to display them nicely
            const grouped = new Map<string, {
              numbers: string;
              limitType: 'limited' | 'blocked';
              maxAmount: number;
              payoutPercent: number;
              includeReversed: boolean;
              betTypes: string[];
            }>();

            numberLimits.forEach((nl: any) => {
              const key = `${nl.numbers}|${nl.limit_type}|${nl.max_amount}|${nl.payout_percent}|${nl.include_reversed}`;
              if (!grouped.has(key)) {
                grouped.set(key, {
                  numbers: nl.numbers,
                  limitType: nl.limit_type,
                  maxAmount: Number(nl.max_amount),
                  payoutPercent: Number(nl.payout_percent),
                  includeReversed: !!nl.include_reversed,
                  betTypes: []
                });
              }
              grouped.get(key)!.betTypes.push(nl.bet_type);
            });

            for (const item of grouped.values()) {
              // Translate bet types to Thai labels
              const betTypeLabels = item.betTypes.map(bt => {
                if (bt === 'run_top') return 'ลอยบน';
                if (bt === 'run_bottom') return 'ลอยล่าง';
                if (bt === 'pak_top') return 'ปักบน';
                if (bt === 'pak_bottom') return 'ปักล่าง';
                if (bt === '2_top') return 'บน';
                if (bt === '2_bottom') return 'ล่าง';
                if (bt === '2_front') return 'หน้า';
                if (bt === '2_center') return 'ถ่าง';
                if (bt === '2_run') return '2ตัวลอย';
                if (bt === '3_top') return listLotteryType === 'thai' ? 'บน' : 'ตรง';
                if (bt === '3_tod') return 'โต๊ด';
                if (bt === '3_bottom') return 'ล่าง';
                if (bt === '4_set') return '4ตัวชุด';
                if (bt === '3_set') return '3ตรงชุด';
                if (bt === '4_float') return 'ลอยแพ';
                if (bt === '5_float') return '5ลอยแพ';
                return bt;
              });

              const typeStr = betTypeLabels.join(', ');
              const reverseSuffix = item.includeReversed ? ' (กลับ)' : '';
              
              if (item.limitType === 'blocked') {
                out += `🚫 ${item.numbers} (${typeStr}): ปิดรับ${reverseSuffix}\n`;
              } else {
                const isSetType = item.betTypes.includes('4_set') || item.betTypes.includes('3_set');
                let amountLabel = '';
                if (isSetType) {
                  const sets = Math.round(item.maxAmount / setPrice);
                  amountLabel = `${sets.toLocaleString('th-TH')} ชุด`;
                } else {
                  amountLabel = `฿${item.maxAmount.toLocaleString('th-TH')}`;
                }
                const payLabel = item.payoutPercent !== 100 ? ` จ่าย ${item.payoutPercent}%` : '';
                out += `⚠️ ${item.numbers} (${typeStr}): ${amountLabel}${payLabel}${reverseSuffix}\n`;
              }
            }
          }
          out += `----------------------`;
          await sendLineReply(replyToken, out);
          continue;
        }

        // ─── COMMAND: /ตั้งอั้นเฉพาะ หรือ /ตั้งอั้นเฉพาะเลข ───
        if (text.startsWith('/ตั้งอั้นเฉพาะ') || text.startsWith('/ตั้งอั้นเฉพาะเลข')) {
          // 1. Group check
          if (!groupLink) {
            await sendLineReply(replyToken, `❌ กลุ่มนี้ยังไม่ได้ผูกกับเจ้ามือ ไม่สามารถตั้งอั้นเฉพาะเลขได้`);
            continue;
          }
          const listDealerId = groupLink.dealer_id;
          const listLotteryType = groupLink.lottery_type;

          // 2. Sender profile check
          const { data: senderProfile } = await supabase
            .from('profiles')
            .select('id, role')
            .eq('line_user_id', userId)
            .eq('is_active', true)
            .maybeSingle();

          if (!senderProfile) {
            await sendLineReply(replyToken, [
              `❌ คุณยังไม่ได้เชื่อมบัญชี LINE ของคุณกับระบบ Big Lotto`,
              userId
            ]);
            continue;
          }

          // Check if sender has authority
          const targetDealerId = listDealerId;
          const isStaffSender = senderProfile?.id === targetDealerId || senderProfile?.role === 'superadmin' || senderProfile?.role === 'admin';
          let isManagerSender = false;
          if (!isStaffSender && targetDealerId) {
            const { data: mgr } = await supabase
              .from('line_managers')
              .select('id')
              .eq('dealer_id', targetDealerId)
              .eq('line_user_id', userId)
              .eq('is_active', true)
              .maybeSingle();
            isManagerSender = !!mgr;
          }
          const isAuthorized = isStaffSender || isManagerSender;

          if (!isAuthorized) {
            await sendLineReply(replyToken, `❌ ขออภัยค่ะ เฉพาะเจ้ามือหรือผู้จัดการกลุ่มเท่านั้นที่มีสิทธิ์ตั้งค่าอั้นเฉพาะเลขได้`);
            continue;
          }
          if (!isPrivateChat && !groupLink.is_admin_group) {
            await sendLineReply(replyToken, ADMIN_GROUP_ONLY_MESSAGE);
            continue;
          }

          // Find the active round
          const { data: targetRounds } = await supabase
            .from('lottery_rounds')
            .select('*')
            .eq('dealer_id', listDealerId)
            .eq('lottery_type', listLotteryType)
            .in('status', ['open', 'closed'])
            .is('dealer_deleted_at', null)
        .is('audit_locked_at', null)
            .order('close_time', { ascending: false })
            .limit(1);

          const activeRound = targetRounds?.[0];
          if (!activeRound) {
            await sendLineReply(replyToken, `❌ หวยประเภท ${listLotteryType.toUpperCase()} ในขณะนี้ยังไม่มีงวดที่เปิดอยู่สำหรับการตั้งอั้นเฉพาะเลข`);
            continue;
          }

          // Split input by newlines
          const lines = text.split('\n').map(l => l.trim()).filter(l => l);
          if (lines.length === 0) continue;

          // Extract commands list (skip command header if standalone line)
          let rawLines = lines;
          const firstLine = lines[0];
          if (firstLine.startsWith('/ตั้งอั้นเฉพาะ') || firstLine.startsWith('/ตั้งอั้นเฉพาะเลข')) {
            const restOfFirstLine = firstLine.replace(/^\/ตั้งอั้นเฉพาะ(เลข)?/, '').trim();
            if (restOfFirstLine) {
              rawLines = [restOfFirstLine, ...lines.slice(1)];
            } else {
              rawLines = lines.slice(1);
            }
          }

          if (rawLines.length === 0) {
            await sendLineReply(replyToken, `❌ กรุณาระบุเลขและเงื่อนไขการอั้นเฉพาะ เช่น\n/ตั้งอั้นเฉพาะ 12 5000 50% ก\n/ตั้งอั้นเฉพาะ 99 บน ปิด`);
            continue;
          }

          // Expand comma-separated numbers in lines
          const expandedRawLines: string[] = [];
          for (const line of rawLines) {
            const cleanCommasLine = line.replace(/\s*,\s*/g, ',');
            const cleanLine = cleanCommasLine.trim().replace(/\s+/g, ' ');
            if (!cleanLine) continue;

            const firstSpaceIndex = cleanLine.indexOf(' ');
            const firstToken = firstSpaceIndex !== -1 ? cleanLine.slice(0, firstSpaceIndex) : cleanLine;

            if (firstToken.includes(',')) {
              const parts = firstToken.split(',').map(p => p.trim()).filter(p => /^\d+$/.test(p));
              if (parts.length > 0) {
                const remainingLine = firstSpaceIndex !== -1 ? cleanLine.slice(firstSpaceIndex) : '';
                for (const part of parts) {
                  expandedRawLines.push(part + remainingLine);
                }
              } else {
                expandedRawLines.push(line);
              }
            } else {
              expandedRawLines.push(line);
            }
          }

          const setPrice = activeRound.set_prices?.['4_top'] || 120;
          let successCount = 0;
          let failCount = 0;
          const successDetails: string[] = [];

          for (const line of expandedRawLines) {
            const parsed = parseSpecificLimitLine(line, listLotteryType, setPrice);
            if (!parsed) {
              failCount++;
              continue;
            }

            const { numbers, betTypes, maxAmount, payoutPercent, limitType, includeReversed, isDelete, combinations3 } = parsed;

            if (isDelete) {
              // 1. Fetch active limits for the round and bet types to conditionally update/delete
              const { data: activeLimits } = await supabase
                .from('number_limits')
                .select('*')
                .eq('round_id', activeRound.id)
                .in('bet_type', betTypes);

              let targets = [numbers];
              if (combinations3 && combinations3.length > 0) {
                targets = combinations3;
              } else if (includeReversed) {
                targets = [numbers, ...getPermutations(numbers)];
              }
              targets = Array.from(new Set(targets));

              if (activeLimits && activeLimits.length > 0) {
                for (const targetNum of targets) {
                  for (const bt of betTypes) {
                    const matchingRows = activeLimits.filter(nl => 
                      nl.bet_type === bt && 
                      (nl.numbers === targetNum || (nl.reversed_numbers && nl.reversed_numbers.includes(targetNum)))
                    );

                    for (const row of matchingRows) {
                      if (includeReversed) {
                        // Delete entire row
                        await supabase
                          .from('number_limits')
                          .delete()
                          .eq('id', row.id);
                      } else {
                        if (row.numbers === targetNum) {
                          if (row.include_reversed && row.reversed_numbers && row.reversed_numbers.length > 0) {
                            const newMain = row.reversed_numbers[0];
                            const newReverses = row.reversed_numbers.slice(1);
                            await supabase
                              .from('number_limits')
                              .update({
                                numbers: newMain,
                                include_reversed: newReverses.length > 0,
                                reversed_numbers: newReverses,
                                updated_at: new Date().toISOString()
                              })
                              .eq('id', row.id);
                          } else {
                            await supabase
                              .from('number_limits')
                              .delete()
                              .eq('id', row.id);
                          }
                        } else {
                          const newReverses = row.reversed_numbers.filter((rn: string) => rn !== targetNum);
                          await supabase
                            .from('number_limits')
                            .update({
                              include_reversed: newReverses.length > 0,
                              reversed_numbers: newReverses,
                              updated_at: new Date().toISOString()
                            })
                            .eq('id', row.id);
                        }
                      }
                    }
                  }
                }
              }

              const revSuffix = includeReversed ? ' และตัวกลับ' : '';
              successDetails.push(`ลบอั้นเลข ${numbers}${revSuffix}`);
              successCount++;
            } else {
              // Upsert records
              if (combinations3 && combinations3.length > 0) {
                // Upsert for combinations of 3 digits
                for (const combo of combinations3) {
                  const reversedNumbers = includeReversed ? getPermutations(combo).filter(p => p !== combo) : [];
                  for (const bt of betTypes) {
                    const record = {
                      round_id: activeRound.id,
                      bet_type: bt,
                      numbers: combo,
                      max_amount: maxAmount,
                      limit_type: limitType,
                      payout_percent: payoutPercent,
                      include_reversed: includeReversed,
                      reversed_numbers: reversedNumbers,
                      is_active: true,
                      updated_at: new Date().toISOString()
                    };
                    await supabase
                      .from('number_limits')
                      .upsert(record, { onConflict: 'round_id,bet_type,numbers' });
                  }
                }
                const label = limitType === 'blocked' ? 'ปิดรับ' : `อั้น ${maxAmount.toLocaleString()} จ่าย ${payoutPercent}%`;
                const revLabel = includeReversed ? ' (กลับ)' : '';
                successDetails.push(`${numbers}: ตั้งเลขชุด ${label}${revLabel}`);
              } else {
                // Single number
                const reversedNumbers = includeReversed ? getPermutations(numbers).filter(p => p !== numbers) : [];
                for (const bt of betTypes) {
                  const record = {
                    round_id: activeRound.id,
                    bet_type: bt,
                    numbers: numbers,
                    max_amount: maxAmount,
                    limit_type: limitType,
                    payout_percent: payoutPercent,
                    include_reversed: includeReversed,
                    reversed_numbers: reversedNumbers,
                    is_active: true,
                    updated_at: new Date().toISOString()
                    };
                  await supabase
                    .from('number_limits')
                    .upsert(record, { onConflict: 'round_id,bet_type,numbers' });
                }
                const label = limitType === 'blocked' ? 'ปิดรับ' : `อั้น ${parsed.isSetLimit ? (maxAmount/setPrice) + ' ชุด' : '฿' + maxAmount.toLocaleString()} จ่าย ${payoutPercent}%`;
                const revLabel = includeReversed ? ' (กลับ)' : '';
                let typeLabel = '';
                if (parsed.specifiedBetTypes && parsed.specifiedBetTypes.length > 0) {
                  const labels = parsed.specifiedBetTypes.map(bt => getThaiBetTypeLabel(bt, listLotteryType));
                  typeLabel = ` (${labels.join(', ')})`;
                }
                successDetails.push(`${numbers}${typeLabel}: ${label}${revLabel}`);
              }
              successCount++;
            }
          }

          let responseText = `✅ ตั้งอั้นเฉพาะเลขเสร็จเรียบร้อยแล้วค่ะ\n`;
          responseText += `สำเร็จ: ${successCount} รายการ\n`;
          if (failCount > 0) {
            responseText += `ล้มเหลว: ${failCount} รายการ (รูปแบบไม่ถูกต้อง)\n`;
          }
          if (successDetails.length > 0) {
            responseText += `----------------------\n`;
            responseText += successDetails.join('\n');
          }

          await sendLineReply(replyToken, responseText);
          continue;
        }

        // ─── COMMAND: /ดูอั้น ───
        if (text === '/ดูอั้น' || text === '/limits') {
          // 1. Group check
          if (!groupLink) {
            await sendLineReply(replyToken, `❌ กลุ่มนี้ยังไม่ได้ผูกกับเจ้ามือ ไม่สามารถเรียกดูข้อมูลยอดอั้นได้`);
            continue;
          }
          const listDealerId = groupLink.dealer_id;
          const listLotteryType = groupLink.lottery_type;

          // 2. Sender profile check
          const { data: senderProfile } = await supabase
            .from('profiles')
            .select('id, role')
            .eq('line_user_id', userId)
            .eq('is_active', true)
            .maybeSingle();

          if (!senderProfile) {
            await sendLineReply(replyToken, [
              `❌ คุณยังไม่ได้เชื่อมบัญชี LINE ของคุณกับระบบ Big Lotto`,
              userId
            ]);
            continue;
          }

          // Check if sender has authority
          const targetDealerId = listDealerId;
          const isStaffSender = senderProfile?.id === targetDealerId || senderProfile?.role === 'superadmin' || senderProfile?.role === 'admin';
          let isManagerSender = false;
          if (!isStaffSender && targetDealerId) {
            const { data: mgr } = await supabase
              .from('line_managers')
              .select('id')
              .eq('dealer_id', targetDealerId)
              .eq('line_user_id', userId)
              .eq('is_active', true)
              .maybeSingle();
            isManagerSender = !!mgr;
          }
          const isAuthorized = isStaffSender || isManagerSender;

          if (!isAuthorized) {
            await sendLineReply(replyToken, `❌ ขออภัยค่ะ เฉพาะเจ้ามือหรือผู้จัดการกลุ่มเท่านั้นที่มีสิทธิ์ตรวจสอบยอดอั้นหลักได้`);
            continue;
          }
          if (!isPrivateChat && !groupLink.is_admin_group) {
            await sendLineReply(replyToken, ADMIN_GROUP_ONLY_MESSAGE);
            continue;
          }

          // Find the active round
          const { data: targetRounds } = await supabase
            .from('lottery_rounds')
            .select('*')
            .eq('dealer_id', listDealerId)
            .eq('lottery_type', listLotteryType)
            .in('status', ['open', 'closed'])
            .is('dealer_deleted_at', null)
        .is('audit_locked_at', null)
            .order('close_time', { ascending: false })
            .limit(1);

          const activeRound = targetRounds?.[0];
          if (!activeRound) {
            await sendLineReply(replyToken, `❌ หวยประเภท ${listLotteryType.toUpperCase()} ในขณะนี้ยังไม่มีงวดที่เปิดรับแทงค่ะ`);
            continue;
          }

          // Fetch type limits
          const { data: typeLimits } = await supabase
            .from('type_limits')
            .select('bet_type, max_per_number')
            .eq('round_id', activeRound.id);

          const typeLimitsMap = new Map<string, number>();
          typeLimits?.forEach(tl => {
            typeLimitsMap.set(tl.bet_type, Number(tl.max_per_number));
          });

          const isLaoOrHanoi = ['lao', 'hanoi'].includes(listLotteryType);
          const defaultTabSettings = getDefaultSettingsObject(listLotteryType);
          const allKeys = Object.keys(defaultTabSettings);

          const roundDateStr = getRoundDisplayDate(activeRound, false);
          const lotteryNameThai = {
            thai: 'หวยไทย',
            lao: 'หวยลาว',
            hanoi: 'หวยฮานอย',
            stock: 'หวยหุ้น',
            yeekee: 'หวยยี่กี'
          }[listLotteryType] || listLotteryType.toUpperCase();

          let out = `📋 ค่าอั้นตามประเภทเลข ${lotteryNameThai}\n`;
          out += `งวดวันที่: ${roundDateStr}\n`;
          out += `----------------------\n`;

          if (isLaoOrHanoi) {
            // Display set limits first in the top section
            const setKeys = ['4_set', '3_set'];
            const setLabels: Record<string, string> = {
              '4_set': '4 ตัวชุด', '4_a1': '4 ตัว A1', '4_b1': '4 ตัว B1', '4_c1': '4 ตัว C1', '4_small': '4 ตัวเล็ก (ล)', '4_big': '4 ตัวใหญ่ (ญ)',
              '3_set': '3 ตัวตรงชุด'
            };
            setKeys.forEach(k => {
              const val = typeLimitsMap.has(k) ? typeLimitsMap.get(k)! : 999999999;
              const limitLabel = val === 999999999 ? 'ไม่อั้น' : `${val.toLocaleString('th-TH')} ชุด`;
              out += `${setLabels[k]}: ${limitLabel}\n`;
            });
            out += `----------------------\n`;
          }

          let displayKeys: string[] = [];
          let labelsMap: Record<string, string> = {};

          if (listLotteryType === 'thai') {
            displayKeys = [
              'run_top', 'run_bottom', 'pak_top', 'pak_bottom',
              '2_top', '2_front', '2_center', '2_run', '2_bottom',
              '3_top', '3_tod', '3_bottom', '4_float', '5_float'
            ];
            labelsMap = {
              run_top: 'ลอยบน:',
              run_bottom: 'ลอยล่าง:',
              pak_top: 'ปักบน:',
              pak_bottom: 'ปักล่าง:',
              '2_top': '2 ตัวบน:',
              '2_front': '2 ตัวหน้า:',
              '2_center': '2 ตัวถ่าง:',
              '2_run': '2 ตัวลอย:',
              '2_bottom': '2 ตัวล่าง:',
              '3_top': '3 ตัวบน:',
              '3_tod': '3 ตัวโต๊ด:',
              '3_bottom': '3 ตัวล่าง:',
              '4_float': '4 ตัวลอย:',
              '5_float': '5 ตัวลอย:'
            };
          } else if (isLaoOrHanoi) {
            displayKeys = [
              'run_top', 'run_bottom', 'pak_top', 'pak_bottom',
              '2_top', '2_front', '2_center', '2_run', '2_bottom',
              '3_top', '3_tod', '4_float', '5_float'
            ];
            labelsMap = {
              run_top: 'ลอยบน:',
              run_bottom: 'ลอยล่าง:',
              pak_top: 'ปักบน:',
              pak_bottom: 'ปักล่าง:',
              '2_top': '2 ตัวบน:',
              '2_front': '2 ตัวหน้า:',
              '2_center': '2 ตัวถ่าง:',
              '2_run': '2 ตัวลอย:',
              '2_bottom': '2 ตัวล่าง:',
              '3_top': '3 ตัวตรง:',
              '3_tod': '3 ตัวโต๊ด:',
              '4_float': '4 ตัวลอย:',
              '5_float': '5 ตัวลอย:'
            };
          } else {
            displayKeys = Object.keys(defaultTabSettings).filter(k => k !== 'bonusEnabled' && k !== 'returnExcessOnOverflow' && k !== '4_set' && k !== '3_set');
            displayKeys.forEach(k => {
              labelsMap[k] = getBetTypeThaiLabel(k, false) + ':';
            });
          }

          // Helper to get length of Thai string without zero-width marks
          const getThaiDisplayLength = (s: string): number => {
            return s.replace(/[\u0e31\u0e34-\u0e3a\u0e47-\u0e4e]/g, '').length;
          };

          displayKeys.forEach(k => {
            const label = labelsMap[k] || k;
            const val = typeLimitsMap.has(k) ? typeLimitsMap.get(k)! : 999999999;
            const limitLabel = val === 999999999 ? 'ไม่อั้น' : `${val.toLocaleString('th-TH')} บาท`;
            
            const visibleLen = getThaiDisplayLength(label);
            const pad = ' '.repeat(Math.max(0, 11 - visibleLen));
            out += `${label}${pad}${limitLabel}\n`;
          });

          await sendLineReply(replyToken, out);
          continue;
        }

        // ─── COMMAND: /ตั้งอั้น ───
        if (text.startsWith('/ตั้งอั้น')) {
          // 1. Group check
          if (!groupLink) {
            await sendLineReply(replyToken, `❌ กลุ่มนี้ยังไม่ได้ผูกกับเจ้ามือ ไม่สามารถตั้งค่าอั้นได้`);
            continue;
          }
          const listDealerId = groupLink.dealer_id;
          const listLotteryType = groupLink.lottery_type;

          // 2. Sender profile check
          const { data: senderProfile } = await supabase
            .from('profiles')
            .select('id, role')
            .eq('line_user_id', userId)
            .eq('is_active', true)
            .maybeSingle();

          if (!senderProfile) {
            await sendLineReply(replyToken, [
              `❌ คุณยังไม่ได้เชื่อมบัญชี LINE ของคุณกับระบบ Big Lotto`,
              userId
            ]);
            continue;
          }

          // Check if sender has authority
          const targetDealerId = listDealerId;
          const isStaffSender = senderProfile?.id === targetDealerId || senderProfile?.role === 'superadmin' || senderProfile?.role === 'admin';
          let isManagerSender = false;
          if (!isStaffSender && targetDealerId) {
            const { data: mgr } = await supabase
              .from('line_managers')
              .select('id')
              .eq('dealer_id', targetDealerId)
              .eq('line_user_id', userId)
              .eq('is_active', true)
              .maybeSingle();
            isManagerSender = !!mgr;
          }
          const isAuthorized = isStaffSender || isManagerSender;

          if (!isAuthorized) {
            await sendLineReply(replyToken, `❌ ขออภัยค่ะ เฉพาะเจ้ามือหรือผู้จัดการกลุ่มเท่านั้นที่มีสิทธิ์ตั้งค่าอั้นได้`);
            continue;
          }
          if (!isPrivateChat && !groupLink.is_admin_group) {
            await sendLineReply(replyToken, ADMIN_GROUP_ONLY_MESSAGE);
            continue;
          }

          // Find the active round
          const { data: targetRounds } = await supabase
            .from('lottery_rounds')
            .select('*')
            .eq('dealer_id', listDealerId)
            .eq('lottery_type', listLotteryType)
            .in('status', ['open', 'closed'])
            .is('dealer_deleted_at', null)
        .is('audit_locked_at', null)
            .order('close_time', { ascending: false })
            .limit(1);

          const activeRound = targetRounds?.[0];
          if (!activeRound) {
            await sendLineReply(replyToken, `❌ หวยประเภท ${listLotteryType.toUpperCase()} ในขณะนี้ยังไม่มีงวดที่เปิดอยู่สำหรับการตั้งค่าอั้น`);
            continue;
          }

          const lines = text.split('\n').map(l => l.trim()).filter(l => l);
          if (lines.length === 0) continue;

          const isLaoOrHanoi = ['lao', 'hanoi'].includes(listLotteryType);
          const defaultTabSettings = getDefaultSettingsObject(listLotteryType);
          const allKeys = Object.keys(defaultTabSettings).filter(k => k !== 'bonusEnabled' && k !== 'returnExcessOnOverflow');
          // For type_limits table, map 3_straight->3_top and 3_tod_single->3_tod to match Web UI
          const limitsKeys = allKeys.map(k => {
            if (k === '3_straight') return '3_top';
            if (k === '3_tod_single') return '3_tod';
            return k;
          });
          // Web UI creates 3_set separately for lao/hanoi but it's not in defaultTabSettings
          if (isLaoOrHanoi && !limitsKeys.includes('3_set')) {
            limitsKeys.push('3_set');
          }

          // Check if it's format B (e.g. "/ตั้งอั้น 1000" or "/ตั้งอั้น 0")
          const firstLine = lines[0];
          const param = firstLine.substring('/ตั้งอั้น'.length).trim();

          if (lines.length === 1 && param && !isNaN(Number(param))) {
            const targetLimit = parseFloat(param);
            const upsertRows = limitsKeys.map(k => {
              return {
                round_id: activeRound.id,
                bet_type: k,
                max_per_number: targetLimit
              };
            });

            // Fetch existing type_limits to preserve payout rates
            const { data: existingLimits } = await supabase
              .from('type_limits')
              .select('bet_type, payout_rate')
              .eq('round_id', activeRound.id);

            const existingPayoutMap = new Map<string, number>();
            existingLimits?.forEach(el => {
              existingPayoutMap.set(el.bet_type, Number(el.payout_rate));
            });

            const rowsWithPayout = upsertRows.map(row => {
              const existingPayout = existingPayoutMap.get(row.bet_type);
              const settingsKey = isLaoOrHanoi
                ? (row.bet_type === '3_top' ? '3_straight' : (row.bet_type === '3_tod' ? '3_tod_single' : row.bet_type))
                : row.bet_type;
              const defaultPayout = defaultTabSettings[settingsKey]?.payout || 1;
              return {
                ...row,
                payout_rate: existingPayout !== undefined ? existingPayout : defaultPayout
              };
            });

            const { error: upsertErr } = await supabase
              .from('type_limits')
              .upsert(rowsWithPayout, { onConflict: 'round_id,bet_type' });

            if (upsertErr) {
              console.error("Failed to set all limits:", upsertErr);
              await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาดในการตั้งค่าอั้นเหมาทุกประเภท`);
            } else {
              await sendLineReply(replyToken, `✅ ตั้งค่าอั้นทุกประเภทเลขของงวดนี้เป็น ฿${targetLimit.toLocaleString('th-TH')} เรียบร้อยแล้วค่ะ!`);
            }
            continue;
          }

          // Otherwise, it's format A (multi-line list)
          const customLines = lines.slice(0);
          let linesToParse = customLines;
          if (firstLine.trim() === '/ตั้งอั้น') {
            linesToParse = lines.slice(1);
          } else {
            const firstLineParsed = firstLine.substring('/ตั้งอั้น'.length).trim();
            if (firstLineParsed) {
              linesToParse = [firstLineParsed, ...lines.slice(1)];
            } else {
              linesToParse = lines.slice(1);
            }
          }

          if (linesToParse.length === 0) {
            await sendLineReply(replyToken, `❌ กรุณาระบุรายการประเภทหวยและยอดอั้นด้วยค่ะ\nตัวอย่าง:\n/ตั้งอั้น\n2 ตัวบน 1000\n3 ตัวบน 500`);
            continue;
          }

          // Fetch existing type_limits to preserve payout rates
          const { data: existingLimits } = await supabase
            .from('type_limits')
            .select('bet_type, payout_rate')
            .eq('round_id', activeRound.id);

          const existingPayoutMap = new Map<string, number>();
          existingLimits?.forEach(el => {
            existingPayoutMap.set(el.bet_type, Number(el.payout_rate));
          });

          const rowsToUpsert: any[] = [];
          let successCount = 0;
          let failCount = 0;
          const updatedLabels: string[] = [];

           linesToParse.forEach(line => {
            const cleanLine = line.trim();
            if (!cleanLine || cleanLine.startsWith('---') || cleanLine.startsWith('___')) return;

            let keyName = '';
            let valStr = '';

            // Check if line contains a colon ':'
            if (cleanLine.includes(':')) {
              const parts = cleanLine.split(':');
              keyName = parts[0].trim();
              valStr = parts.slice(1).join(':').trim();
            } else {
              // Fallback to space-separated split (old format: e.g. "2 ตัวบน 1000")
              const parts = cleanLine.split(/\s+/).filter(p => p);
              if (parts.length >= 2) {
                valStr = parts[parts.length - 1];
                keyName = parts.slice(0, parts.length - 1).join(' ').trim();
              } else {
                failCount++;
                return;
              }
            }

            // Clean up the value (remove commas, spaces, units like บาท or ชุด, or Baht symbol)
            const cleanedValStr = valStr.replace(/(บาท|ชุด|฿|,|\s)/g, '').trim();

            let limitVal = parseFloat(cleanedValStr);
            if (cleanedValStr === 'ไม่อั้น' || cleanedValStr === 'ไมอน' || cleanedValStr === 'ไม่อน') {
              limitVal = 999999999;
            }

            if (isNaN(limitVal)) {
              failCount++;
              return;
            }

            // Map key name to bet_type key
            let betTypeKey: string | null = null;
            const w = keyName.replace(/\s+/g, '');
            if (/^(4ตัวชุด|4ชุด)$/.test(w)) {
              betTypeKey = '4_set';
            } else if (/^(3ตัวตรงชุด|3ตรงชุด|3ชุด)$/.test(w)) {
              betTypeKey = '3_set';
            } else if (/^(3ตัวตรง|3ตรง|ตรง)$/.test(w)) {
              // For limits, we map "3 ตัวตรง" to "3_top" across all lotteries
              betTypeKey = '3_top';
            } else if (/^(3ตัวโต๊ด|3โต๊ด|โต๊ด|โตด)$/.test(w)) {
              // For limits, we map "3 ตัวโต๊ด" to "3_tod" across all lotteries
              betTypeKey = '3_tod';
            } else {
              betTypeKey = mapThaiToBetType(keyName, isLaoOrHanoi);
            }

            if (!betTypeKey) {
              failCount++;
              return;
            }

            const existingPayout = existingPayoutMap.get(betTypeKey);
            const settingsKey = isLaoOrHanoi
              ? (betTypeKey === '3_top' ? '3_straight' : (betTypeKey === '3_tod' ? '3_tod_single' : betTypeKey))
              : betTypeKey;
            const defaultPayout = defaultTabSettings[settingsKey]?.payout || 1;

            rowsToUpsert.push({
              round_id: activeRound.id,
              bet_type: betTypeKey,
              max_per_number: limitVal,
              payout_rate: existingPayout !== undefined ? existingPayout : defaultPayout
            });

            // Format correct label for confirmation message
            let displayLabel = '';
            let limitLabel = '';

            if (betTypeKey === '4_set' || betTypeKey === '3_set') {
              displayLabel = betTypeKey === '4_set' ? '4 ตัวชุด' : '3 ตัวตรงชุด';
              limitLabel = limitVal === 999999999 ? 'ไม่อั้น' : `${limitVal.toLocaleString('th-TH')} ชุด`;
            } else {
              displayLabel = getBetTypeThaiLabel(betTypeKey, isLaoOrHanoi);
              limitLabel = limitVal === 999999999 ? 'ไม่อั้น' : `฿${limitVal.toLocaleString('th-TH')}`;
            }

            updatedLabels.push(`${displayLabel}: อั้น ${limitLabel}`);
            successCount++;
          });

          if (successCount > 0) {
            const { error: upsertErr } = await supabase
              .from('type_limits')
              .upsert(rowsToUpsert, { onConflict: 'round_id,bet_type' });

            if (upsertErr) {
              console.error("Failed to update type limits:", upsertErr);
              await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาดในการบันทึกค่าอั้นลงฐานข้อมูล`);
            } else {
              let resStr = `✅ ตั้งค่าอั้นของงวดนี้สำเร็จ ${successCount} รายการ:\n`;
              resStr += updatedLabels.join('\n');
              if (failCount > 0) {
                resStr += `\n⚠️ ข้ามรายการที่รูปแบบไม่ถูกต้อง ${failCount} รายการ`;
              }
              await sendLineReply(replyToken, resStr);
            }
          } else {
            await sendLineReply(replyToken, `❌ ไม่พบรายการตั้งค่าอั้นที่ถูกต้อง กรุณาพิมพ์ประเภทเลขพร้อมระบุยอดอั้นแยกด้วยช่องว่าง เช่น:\n2 ตัวบน 1000`);
          }
          continue;
        }

        // ─── COMMAND: /ดูอัตรา ───
        if (text.startsWith('/ดูอัตรา')) {
          // 1. Group check
          if (!groupLink) {
            await sendLineReply(replyToken, `❌ กลุ่มนี้ยังไม่ได้ผูกกับเจ้ามือ ไม่สามารถเรียกดูข้อมูลอัตราได้`);
            continue;
          }
          const listDealerId = groupLink.dealer_id;
          const listLotteryType = groupLink.lottery_type;

          // 2. Sender profile check
          const { data: senderProfile } = await supabase
            .from('profiles')
            .select('id, full_name, role')
            .eq('line_user_id', userId)
            .eq('is_active', true)
            .maybeSingle();

          if (!senderProfile) {
            await sendLineReply(replyToken, [
              `❌ คุณยังไม่ได้เชื่อมบัญชี LINE ของคุณกับระบบ Big Lotto`,
              userId
            ]);
            continue;
          }

          // Check if sender has authority
          const targetDealerId = listDealerId;
          const isStaffSender = senderProfile?.id === targetDealerId || senderProfile?.role === 'superadmin' || senderProfile?.role === 'admin';
          let isManagerSender = false;
          if (!isStaffSender && targetDealerId) {
            const { data: mgr } = await supabase
              .from('line_managers')
              .select('id')
              .eq('dealer_id', targetDealerId)
              .eq('line_user_id', userId)
              .eq('is_active', true)
              .maybeSingle();
            isManagerSender = !!mgr;
          }
          const isAuthorized = isStaffSender || isManagerSender;

          if (isAuthorized && !isPrivateChat && !groupLink.is_admin_group) {
            await sendLineReply(replyToken, ADMIN_GROUP_ONLY_MESSAGE);
            continue;
          }

          const rawSearchKey = text.substring('/ดูอัตรา'.length).trim();
          let targetLotteryType = listLotteryType;
          let searchKey = rawSearchKey;

          if (rawSearchKey) {
            const parts = rawSearchKey.split(/\s+/);
            if (parts.length > 0) {
              const lastPart = parts[parts.length - 1];
              const matchedType = mapThaiToLotteryType(lastPart);
              if (matchedType) {
                targetLotteryType = matchedType;
                searchKey = parts.slice(0, parts.length - 1).join(' ').trim();
              }
            }
          }

          let targetMemberId = senderProfile.id;
          let targetMemberName = senderProfile.full_name;

          if (searchKey) {
            // Authorized view of other member
            if (!isAuthorized) {
              await sendLineReply(replyToken, `❌ ขออภัยค่ะ เฉพาะเจ้ามือหรือผู้จัดการกลุ่มเท่านั้นที่สามารถเรียกดูอัตราจ่ายของสมาชิกท่านอื่นได้`);
              continue;
            }

            // Search member in profiles
            const isUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(searchKey);
            let query = supabase.from('profiles').select('id, full_name');
            if (isUUID) {
              query = query.or(`full_name.ilike.%${searchKey}%,id.eq.${searchKey}`);
            } else {
              query = query.ilike('full_name', `%${searchKey}%`);
            }
            const { data: profiles } = await query;

            if (!profiles || profiles.length === 0) {
              await sendLineReply(replyToken, `❌ ไม่พบสมาชิกที่ตรงกับ "${searchKey}"`);
              continue;
            }
            
            let matchedProfile = profiles[0];
            if (profiles.length > 1) {
              const exactMatch = profiles.find(p => p.full_name?.trim() === searchKey);
              if (exactMatch) {
                matchedProfile = exactMatch;
              } else {
                const matchedList = profiles.map(p => `- ${p.full_name} (ID: ${p.id})`).join('\n');
                await sendLineReply(replyToken, `⚠️ พบสมาชิกมากกว่า 1 คนตรงกับ "${searchKey}" กรุณาระบุชื่อให้เจาะจงขึ้น หรือใช้ ID:\n${matchedList}`);
                continue;
              }
            }

            targetMemberId = matchedProfile.id;
            targetMemberName = matchedProfile.full_name;
          }

          // Fetch member's user_settings
          const { data: memberSettings } = await supabase
            .from('user_settings')
            .select('lottery_settings')
            .eq('user_id', targetMemberId)
            .eq('dealer_id', listDealerId)
            .maybeSingle();

          const activeTabSettings = memberSettings?.lottery_settings?.[targetLotteryType] || {};
          const defaultTabSettings = getDefaultSettingsObject(targetLotteryType);
          
          // 3. Render output in requested table format
          const lotteryNameThai = {
            thai: 'หวยไทย',
            lao: 'หวยลาว',
            hanoi: 'หวยฮานอย',
            stock: 'หวยหุ้น',
            yeekee: 'หวยยี่กี'
          }[targetLotteryType] || targetLotteryType.toUpperCase();

          let out = `📋 ค่าคอมและอัตราจ่ายของ: คุณ ${targetMemberName}\n`;
          out += `ประเภทหวย: ${lotteryNameThai}\n`;
          out += `----------------------\n`;

          const isLaoOrHanoi = ['lao', 'hanoi'].includes(targetLotteryType);

          if (isLaoOrHanoi) {
            // Render 4_set first
            const setSettings = activeTabSettings['4_set'] || defaultTabSettings['4_set'] || {};
            const setPrice = setSettings.setPrice || 120;
            const comm = setSettings.commission !== undefined ? setSettings.commission : 25;
            const prizes = setSettings.prizes || {};

            out += `4 ตัวชุด | ค่าคอม | อัตราจ่าย\n`;
            out += `ราคาขายชุดละ ${setPrice}  ค่าคอม ${comm} บาท\n`;
            out += `ประเภทรางวัล\tเงินรางวัล (บาท/ชุด)\n`;
            out += `4 ตัวตรงชุด  | ${prizes['4_straight_set'] || 100000}\n`;
            out += `4 ตัวโต๊ดชุด | ${prizes['4_tod_set'] || 4000}\n`;
            out += `3 ตัวตรงชุด  | ${prizes['3_straight_set'] || 30000}\n`;
            out += `3 ตัวโต๊ดชุด | ${prizes['3_tod_set'] || 3000}\n`;
            out += `2 ตัวหน้าชุด | ${prizes['2_front_set'] || 1000}\n`;
            out += `2 ตัวหลังชุด | ${prizes['2_back_set'] || 1000}\n`;
            out += `------------------------\n`;
          }

          out += `ประเภทเลข | ค่าคอม % | อัตราจ่าย (เท่า)\n`;

          let displayKeys: string[] = [];
          let labelsMap: Record<string, string> = {};

          if (targetLotteryType === 'thai') {
            displayKeys = [
              'run_top', 'run_bottom', 'pak_top', 'pak_bottom',
              '2_top', '2_front', '2_center', '2_run', '2_bottom',
              '3_top', '3_tod', '3_bottom', '4_float', '5_float'
            ];
            labelsMap = {
              run_top: 'ลอยบน:',
              run_bottom: 'ลอยล่าง:',
              pak_top: 'ปักบน:',
              pak_bottom: 'ปักล่าง:',
              '2_top': '2 ตัวบน:',
              '2_front': '2 ตัวหน้า:',
              '2_center': '2 ตัวถ่าง:',
              '2_run': '2 ตัวลอย:',
              '2_bottom': '2 ตัวล่าง:',
              '3_top': '3 ตัวบน:',
              '3_tod': '3 ตัวโต๊ด:',
              '3_bottom': '3 ตัวล่าง',
              '4_float': '4 ตัวลอย:',
              '5_float': '5 ตัวลอย:'
            };
          } else if (isLaoOrHanoi) {
            displayKeys = [
              'run_top', 'run_bottom', 'pak_top', 'pak_bottom',
              '2_top', '2_front', '2_center', '2_run', '2_bottom',
              '3_straight', '3_tod_single', '4_float', '5_float'
            ];
            labelsMap = {
              run_top: 'ลอยบน:',
              run_bottom: 'ลอยล่าง:',
              pak_top: 'ปักบน:',
              pak_bottom: 'ปักล่าง:',
              '2_top': '2 ตัวบน:',
              '2_front': '2 ตัวหน้า:',
              '2_center': '2 ตัวถ่าง:',
              '2_run': '2 ตัวลอย:',
              '2_bottom': '2 ตัวล่าง:',
              '3_straight': '3 ตัวตรง:',
              '3_tod_single': '3 ตัวโต๊ด:',
              '4_float': '4 ตัวลอย:',
              '5_float': '5 ตัวลอย:'
            };
          } else {
            // General display for other lotteries
            displayKeys = Object.keys(defaultTabSettings).filter(k => k !== 'bonusEnabled' && k !== 'returnExcessOnOverflow' && k !== '4_set');
            displayKeys.forEach(k => {
              labelsMap[k] = getBetTypeThaiLabel(k, false) + ':';
            });
          }

          // Helper to get length of Thai string without zero-width marks
          const getThaiDisplayLength = (s: string): number => {
            return s.replace(/[\u0e31\u0e34-\u0e3a\u0e47-\u0e4e]/g, '').length;
          };

          displayKeys.forEach(k => {
            const currentVal = activeTabSettings[k] || defaultTabSettings[k] || {};
            const comm = currentVal.commission !== undefined ? currentVal.commission : 0;
            const payout = currentVal.payout !== undefined ? currentVal.payout : 0;
            const label = labelsMap[k] || k;
            
            const visibleLen = getThaiDisplayLength(label);
            const pad = ' '.repeat(Math.max(0, 10 - visibleLen));
            out += `${label}${pad} | ${comm} | ${payout}\n`;
          });

          await sendLineReply(replyToken, out);
          continue;
        }

        // ─── COMMAND: /ตั้งอัตรา ───
        if (text.startsWith('/ตั้งอัตรา')) {
          // 1. Group check
          if (!groupLink) {
            await sendLineReply(replyToken, `❌ กลุ่มนี้ยังไม่ได้ผูกกับเจ้ามือ ไม่สามารถตั้งค่าอัตราได้`);
            continue;
          }
          const listDealerId = groupLink.dealer_id;
          const listLotteryType = groupLink.lottery_type;

          // 2. Sender profile check
          const { data: senderProfile } = await supabase
            .from('profiles')
            .select('id, role')
            .eq('line_user_id', userId)
            .eq('is_active', true)
            .maybeSingle();

          if (!senderProfile) {
            await sendLineReply(replyToken, [
              `❌ คุณยังไม่ได้เชื่อมบัญชี LINE ของคุณกับระบบ Big Lotto`,
              userId
            ]);
            continue;
          }

          // Check if sender has authority
          const targetDealerId = listDealerId;
          const isStaffSender = senderProfile?.id === targetDealerId || senderProfile?.role === 'superadmin' || senderProfile?.role === 'admin';
          let isManagerSender = false;
          if (!isStaffSender && targetDealerId) {
            const { data: mgr } = await supabase
              .from('line_managers')
              .select('id')
              .eq('dealer_id', targetDealerId)
              .eq('line_user_id', userId)
              .eq('is_active', true)
              .maybeSingle();
            isManagerSender = !!mgr;
          }
          const isAuthorized = isStaffSender || isManagerSender;

          if (!isAuthorized) {
            await sendLineReply(replyToken, `❌ ขออภัยค่ะ เฉพาะเจ้ามือหรือผู้จัดการกลุ่มเท่านั้นที่มีสิทธิ์ตั้งค่าเรทสมาชิกได้`);
            continue;
          }
          if (!isPrivateChat && !groupLink.is_admin_group) {
            await sendLineReply(replyToken, ADMIN_GROUP_ONLY_MESSAGE);
            continue;
          }

          // Parse the lines
          const lines = text.split('\n').map(l => l.trim()).filter(l => l);
          if (lines.length === 0) continue;

          const firstLine = lines[0];
          const rawSearchKey = firstLine.substring('/ตั้งอัตรา'.length).trim();

          if (!rawSearchKey) {
            await sendLineReply(replyToken, `❌ กรุณาระบุชื่อหรือ ID ของสมาชิกที่ต้องการตั้งค่า\nตัวอย่าง:\n/ตั้งอัตรา น้องน้ำ ไทย\n2 ตัวบน 15 65`);
            continue;
          }

          const isResetDefault = rawSearchKey.includes('ค่าเริ่มต้น');
          let cleanedRawSearchKey = rawSearchKey.replace('ค่าเริ่มต้น', '').trim();

          let targetLotteryType = listLotteryType;
          let searchKey = cleanedRawSearchKey;

          const parts = cleanedRawSearchKey.split(/\s+/);
          if (parts.length > 0) {
            const lastPart = parts[parts.length - 1];
            const matchedType = mapThaiToLotteryType(lastPart);
            if (matchedType) {
              targetLotteryType = matchedType;
              searchKey = parts.slice(0, parts.length - 1).join(' ').trim();
            }
          }

          // Search member
          const isUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(searchKey);
          let query = supabase.from('profiles').select('id, full_name');
          if (isUUID) {
            query = query.or(`full_name.ilike.%${searchKey}%,id.eq.${searchKey}`);
          } else {
            query = query.ilike('full_name', `%${searchKey}%`);
          }
          const { data: profiles } = await query;

          if (!profiles || profiles.length === 0) {
            await sendLineReply(replyToken, `❌ ไม่พบสมาชิกที่ตรงกับ "${searchKey}"`);
            continue;
          }

          let matchedProfile = profiles[0];
          if (profiles.length > 1) {
            const exactMatch = profiles.find(p => p.full_name?.trim() === searchKey);
            if (exactMatch) {
              matchedProfile = exactMatch;
            } else {
              const matchedList = profiles.map(p => `- ${p.full_name} (ID: ${p.id})`).join('\n');
              await sendLineReply(replyToken, `⚠️ พบสมาชิกมากกว่า 1 คนตรงกับ "${searchKey}" กรุณาระบุชื่อให้เจาะจงขึ้น หรือใช้ ID:\n${matchedList}`);
              continue;
            }
          }

          const targetMemberId = matchedProfile.id;
          const targetMemberName = matchedProfile.full_name;

          // Fetch current user settings
          const { data: userSettings } = await supabase
            .from('user_settings')
            .select('lottery_settings')
            .eq('user_id', targetMemberId)
            .eq('dealer_id', listDealerId)
            .maybeSingle();

          const existingLotterySettings = userSettings?.lottery_settings || {};
          let targetTabSettings = { ...(existingLotterySettings[targetLotteryType] || {}) };

          const isLaoOrHanoi = ['lao', 'hanoi'].includes(targetLotteryType);
          const defaultTabSettings = getDefaultSettingsObject(targetLotteryType);

          if (isResetDefault) {
            targetTabSettings = { ...defaultTabSettings };
            existingLotterySettings[targetLotteryType] = targetTabSettings;

            const { error: upsertErr } = await supabase
              .from('user_settings')
              .upsert({
                user_id: targetMemberId,
                dealer_id: listDealerId,
                lottery_settings: existingLotterySettings,
                updated_at: new Date().toISOString()
              }, { onConflict: 'user_id,dealer_id' });

            if (upsertErr) {
              console.error("Failed to reset user settings to default:", upsertErr);
              await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาดในการตั้งค่าเรทเริ่มต้นสำหรับคุณ ${targetMemberName} (${targetLotteryType.toUpperCase()})`);
            } else {
              await sendLineReply(replyToken, `✅ ตั้งค่าอัตราจ่ายและคอมมิชชันของคุณ ${targetMemberName} ของหวยประเภท ${targetLotteryType.toUpperCase()} กลับสู่ "ค่าเริ่มต้น" สำเร็จแล้วค่ะ!`);
            }
            continue;
          }

          const customLines = lines.slice(1);
          if (customLines.length === 0) {
            await sendLineReply(replyToken, `❌ กรุณาระบุรายการเรทที่ต้องการตั้งค่าถัดจากบรรทัดแรก\nตัวอย่าง:\n/ตั้งอัตรา ${targetMemberName} ${targetLotteryType.toUpperCase()}\n2 ตัวบน 15 65\n3 ตัวบน 30 550`);
            continue;
          }

          let successCount = 0;
          let failCount = 0;
          const updatedLabels: string[] = [];

          // Helper to map prize name of set to key
          const mapPrizeNameToKey = (name: string): string | null => {
            const w = name.trim().replace(/\s+/g, '').replace('ชุด', '');
            if (/^(4ตัวตรง|4ตรง)$/.test(w)) return '4_straight_set';
            if (/^(4ตัวโต๊ด|4โต๊ด|4โตด)$/.test(w)) return '4_tod_set';
            if (/^(3ตัวตรง|3ตรง)$/.test(w)) return '3_straight_set';
            if (/^(3ตัวโต๊ด|3โต๊ด|3โตด)$/.test(w)) return '3_tod_set';
            if (/^(2ตัวหน้า|2หน้า)$/.test(w)) return '2_front_set';
            if (/^(2ตัวหลัง|2หลัง)$/.test(w)) return '2_back_set';
            return null;
          };

          customLines.forEach(line => {
            const cleanLine = line.trim();
            if (!cleanLine || cleanLine.startsWith('---') || cleanLine.startsWith('___')) return;

            // 1. Check if it matches: ราคาขายชุดละ 120  ค่าคอม 25 บาท
            const matchPriceComm = cleanLine.match(/ราคาขายชุดละ\s*([\d.]+)\s*ค่าคอม\s*([\d.]+)\s*บาท/);
            if (matchPriceComm) {
              const setPrice = parseFloat(matchPriceComm[1]);
              const comm = parseFloat(matchPriceComm[2]);
              if (!isNaN(setPrice) && !isNaN(comm)) {
                if (!targetTabSettings['4_set']) {
                  targetTabSettings['4_set'] = { prizes: {} };
                }
                targetTabSettings['4_set'].setPrice = setPrice;
                targetTabSettings['4_set'].commission = comm;
                updatedLabels.push(`4 ตัวชุด: ราคาชุดละ ฿${setPrice} ค่าคอม ${comm} บาท`);
                successCount++;
                return;
              }
            }

            // 2. Check if the line contains a pipe '|'
            if (cleanLine.includes('|')) {
              const parts = cleanLine.split('|').map(p => p.trim());
              
              if (parts.length === 2) {
                // Could be a prize config: e.g. "4 ตัวตรงชุด | 100000"
                const prizeKey = mapPrizeNameToKey(parts[0]);
                if (prizeKey) {
                  const val = parseFloat(parts[1]);
                  if (!isNaN(val)) {
                    if (!targetTabSettings['4_set']) {
                      targetTabSettings['4_set'] = { prizes: {} };
                    }
                    if (!targetTabSettings['4_set'].prizes) {
                      targetTabSettings['4_set'].prizes = {};
                    }
                    targetTabSettings['4_set'].prizes[prizeKey] = val;
                    
                    const labelMap: Record<string, string> = {
                      '4_straight_set': '4 ตัวตรงชุด',
                      '4_tod_set': '4 ตัวโต๊ดชุด',
                      '3_straight_set': '3 ตัวตรงชุด',
                      '3_tod_set': '3 ตัวโต๊ดชุด',
                      '2_front_set': '2 ตัวหน้าชุด',
                      '2_back_set': '2 ตัวหลังชุด'
                    };
                    const displayLabel = labelMap[prizeKey] || prizeKey;
                    updatedLabels.push(`${displayLabel}: ฿${val.toLocaleString('th-TH')}`);
                    successCount++;
                    return;
                  }
                }
                
                failCount++;
                return;
              }

              if (parts.length >= 3) {
                // General rate line: e.g. "ลอยบน: | 10 | 3"
                const typeName = parts[0].replace(':', '').trim();
                const betTypeKey = mapThaiToBetType(typeName, isLaoOrHanoi);
                if (!betTypeKey) {
                  failCount++;
                  return;
                }

                const comm = parseFloat(parts[1]);
                const payout = parseFloat(parts[2]);

                if (isNaN(comm) || isNaN(payout)) {
                  failCount++;
                  return;
                }

                if (!targetTabSettings[betTypeKey]) {
                  targetTabSettings[betTypeKey] = {};
                }
                targetTabSettings[betTypeKey].commission = comm;
                targetTabSettings[betTypeKey].payout = payout;

                updatedLabels.push(`${getBetTypeThaiLabel(betTypeKey, isLaoOrHanoi)}: คอม ${comm}% จ่าย ${payout} เท่า`);
                successCount++;
                return;
              }

              failCount++;
              return;
            }

            // 3. Fallback to space-separated values (old format): e.g. "2 ตัวบน 15 65"
            const parts = cleanLine.split(/\s+/).filter(p => p);
            if (parts.length >= 3) {
              const payoutRateStr = parts[parts.length - 1];
              const commissionStr = parts[parts.length - 2];
              const typeName = parts.slice(0, parts.length - 2).join(' ').replace(':', '').trim();

              const betTypeKey = mapThaiToBetType(typeName, isLaoOrHanoi);
              if (!betTypeKey) {
                failCount++;
                return;
              }

              const comm = parseFloat(commissionStr);
              const payout = parseFloat(payoutRateStr);

              if (isNaN(comm) || isNaN(payout)) {
                failCount++;
                return;
              }

              if (!targetTabSettings[betTypeKey]) {
                targetTabSettings[betTypeKey] = {};
              }
              targetTabSettings[betTypeKey].commission = comm;
              targetTabSettings[betTypeKey].payout = payout;

              updatedLabels.push(`${getBetTypeThaiLabel(betTypeKey, isLaoOrHanoi)}: คอม ${comm}% จ่าย ${payout} เท่า`);
              successCount++;
              return;
            }

            failCount++;
          });

          if (successCount > 0) {
            existingLotterySettings[targetLotteryType] = targetTabSettings;

            const { error: upsertErr } = await supabase
              .from('user_settings')
              .upsert({
                user_id: targetMemberId,
                dealer_id: listDealerId,
                lottery_settings: existingLotterySettings,
                updated_at: new Date().toISOString()
              }, { onConflict: 'user_id,dealer_id' });

            if (upsertErr) {
              console.error("Failed to update user settings:", upsertErr);
              await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาดในระบบฐานข้อมูลขณะบันทึกเรท`);
            } else {
              let resStr = `✅ ตั้งค่าเรทหวยประเภท ${targetLotteryType.toUpperCase()} ให้คุณ ${targetMemberName} สำเร็จ ${successCount} รายการ:\n`;
              resStr += updatedLabels.join('\n');
              if (failCount > 0) {
                resStr += `\n⚠️ ข้ามรายการที่รูปแบบไม่ถูกต้อง ${failCount} รายการ`;
              }
              await sendLineReply(replyToken, resStr);
            }
          } else {
            await sendLineReply(replyToken, `❌ ไม่พบรายการตั้งค่าที่ถูกต้อง กรุณาพิมพ์ประเภทเลขพร้อมระบุค่าคอมและราคาจ่ายแยกด้วยช่องว่าง เช่น:\n2 ตัวบน 15 65`);
          }
          continue;
        }

        // ─── COMMAND 5: /โพย หรือ /bill ───
        if (text.startsWith('/bill') || text.startsWith('/โพย')) {
          if (groupLink && groupLink.member_permissions?.bill === false) {
            const { data: senderProfile } = await supabase
              .from('profiles')
              .select('id, role')
              .eq('line_user_id', userId)
              .maybeSingle();
            const targetDealerId = groupLink.dealer_id;
            const isStaffSender = senderProfile?.id === targetDealerId || senderProfile?.role === 'superadmin' || senderProfile?.role === 'admin';
            let isManagerSender = false;
            if (!isStaffSender && targetDealerId) {
              const { data: mgr } = await supabase
                .from('line_managers')
                .select('id')
                .eq('dealer_id', targetDealerId)
                .eq('line_user_id', userId)
                .eq('is_active', true)
                .maybeSingle();
              isManagerSender = !!mgr;
            }
            if (!isStaffSender && !isManagerSender) {
              await sendLineReply(replyToken, `❌ ดีลเลอร์ปิดการใช้งานเรียกดูใบโพยสำหรับสมาชิกในกลุ่มนี้`);
              continue;
            }
          }

          let billCode = '';
          try {
            if (text.startsWith('/bill')) {
              billCode = text.substring('/bill'.length).trim();
            } else if (text.startsWith('/โพย')) {
              billCode = text.substring('/โพย'.length).trim();
            }

            const winMatch = billCode.match(/^(?:ถูก|win|won)(?:\s+(.+)|(\d.*))?$/i);
            const isWinningAny = !!winMatch;
            const rawWinArg = (winMatch?.[1] || winMatch?.[2])?.trim() || '';
            const parsedWinParam = parseMemberAndRoundDateParam(rawWinArg);
            const requestedWinRoundDate = parsedWinParam?.dateStr || null;
            const rawWinDateParam = parsedWinParam?.rawDate || '';
            const targetMemberId = parsedWinParam?.memberParam || null;
            const requestedWinSession = parsedWinParam?.sessionNumber || null;
            const isWinningMemberQuery = isWinningAny && !!targetMemberId;
            const isWinningQuery = isWinningAny && !targetMemberId;

            if (isWinningQuery || isWinningMemberQuery) {
              let listDealerId = null;
              let listLotteryType = null;
              let hasAccess = false;

              if (groupLink) {
                listDealerId = groupLink.dealer_id;
                listLotteryType = groupLink.lottery_type;
                hasAccess = true;
              } else if (privateSession) {
                listDealerId = privateSession.dealer_id;
                listLotteryType = privateSession.lottery_type;
                hasAccess = true;
              }

              if (!hasAccess) {
                await sendLineReply(replyToken, `❌ กลุ่มนี้ยังไม่ได้ผูกกับเจ้ามือ หรือท่านยังไม่ได้เชื่อมต่อระบบส่งโพยส่วนตัวค่ะ`);
                continue;
              }

              // 2. Identify the sender's linked profile (or assistant mapping)
              let { data: senderProfile } = await supabase
                .from('profiles')
                .select('id, full_name, role')
                .eq('line_user_id', userId)
                .eq('is_active', true)
                .maybeSingle();

              const targetDealerId = listDealerId;
              const isDirectStaffSender = senderProfile?.id === targetDealerId || senderProfile?.role === 'superadmin' || senderProfile?.role === 'admin';
              let isManagerSender = false;
              if (!isDirectStaffSender && targetDealerId) {
                const { data: mgr } = await supabase
                  .from('line_managers')
                  .select('id')
                  .eq('dealer_id', targetDealerId)
                  .eq('line_user_id', userId)
                  .eq('is_active', true)
                  .maybeSingle();
                isManagerSender = !!mgr;
              }
              const isStaffSender = isDirectStaffSender;
              let winAssistantUidFilter: string | null = null;
              let winDisplaySenderName = senderProfile?.full_name || 'สมาชิก';

              if (!isStaffSender && !isManagerSender && targetDealerId) {
                if (groupLink && !isPrivateChat && isSinglePrimaryGroup(groupLink)) {
                  const { data: gpWinAsst } = await supabase
                    .from('line_group_assistants')
                    .select('id, assistant_name, can_view_summary, is_active')
                    .eq('line_group_id', groupId)
                    .eq('line_user_id', userId)
                    .maybeSingle();

                  const resolvedWin = resolveSinglePrimarySender({
                    groupLink,
                    senderProfile,
                    senderLineUserId: userId,
                    isStaffOrManager: false,
                    groupAssistant: gpWinAsst as GroupAssistantMeta | null,
                  });

                  if (resolvedWin.mode === 'blocked_assistant') {
                    await sendLineReply(replyToken, `❌ สิทธิ์การใช้งานของคุณในกลุ่มนี้ถูกปิดไว้ชั่วคราวค่ะ`);
                    continue;
                  }
                  if (resolvedWin.mode === 'group_assistant') {
                    if (!resolvedWin.canViewSummary) {
                      await sendLineReply(
                        replyToken,
                        `❌ บัญชีผู้ช่วยคีย์ของคุณยังไม่ได้รับอนุญาตให้ดูโพยถูกค่ะ กรุณาแจ้งเจ้ามือเปิดสิทธิ์ให้ในหน้าตั้งค่า LINE Bot`
                      );
                      continue;
                    }
                    const { data: primaryProf } = await supabase
                      .from('profiles')
                      .select('id, full_name, role')
                      .eq('id', resolvedWin.targetProfileId)
                      .eq('is_active', true)
                      .maybeSingle();
                    if (primaryProf) {
                      senderProfile = primaryProf;
                      winAssistantUidFilter = userId;
                      winDisplaySenderName = resolvedWin.assistantDisplayName;
                    }
                  }
                } else {
                  const { data: winAssistant } = await supabase
                    .from('member_line_assistants')
                    .select('id, profile_id, assistant_name, can_view_summary')
                    .eq('dealer_id', targetDealerId)
                    .eq('line_user_id', userId)
                    .eq('is_active', true)
                    .maybeSingle();

                  if (winAssistant) {
                    if (!canAssistantRunCommand(winAssistant, 'summary')) {
                      await sendLineReply(
                        replyToken,
                        `❌ บัญชีผู้ช่วยคีย์ของคุณเปิดสิทธิ์ไว้สำหรับคีย์โพยเท่านั้น หากต้องการดูโพยถูกกรุณาแจ้งเจ้ามือเปิดสิทธิ์ให้ค่ะ`
                      );
                      continue;
                    }
                    const { data: primaryProf } = await supabase
                      .from('profiles')
                      .select('id, full_name, role')
                      .eq('id', winAssistant.profile_id)
                      .eq('is_active', true)
                      .maybeSingle();
                    if (primaryProf) {
                      senderProfile = primaryProf;
                      winAssistantUidFilter = userId;
                      winDisplaySenderName = winAssistant.assistant_name || senderProfile?.full_name || 'ผู้ช่วยคีย์';
                    }
                  }
                }
              }

              if (!senderProfile) {
                await sendLineReply(replyToken, [
                  `❌ คุณยังไม่ได้เชื่อมบัญชี LINE ของคุณกับระบบ Big Lotto\nกรุณานำ LINE User ID ด้านล่างไปใส่ในเมนูโปรไฟล์บนเว็บเพื่อเชื่อมต่อ`,
                  userId
                ]);
                continue;
              }

              // 3. Check sender permissions (Authorized roles: superadmin, admin, dealer, manager)
              const isAuthorized = isStaffSender || isManagerSender;

              // In member groups (!is_admin_group), block admin/manager from dumping all-member winners
              // unless they explicitly target a specific member [id] (e.g. /โพยถูก 10028 or /โพยถูก 10028 01-12-69)
              if (isAuthorized && !isPrivateChat && !groupLink?.is_admin_group && !isWinningBillsCommandAllowedInMemberGroup(rawWinArg)) {
                await sendLineReply(replyToken, ADMIN_GROUP_ONLY_MESSAGE);
                continue;
              }

              // Non-admin trying to query another member's winning slips
              if (isWinningMemberQuery && targetMemberId && !isAuthorized) {
                await sendLineReply(replyToken, `❌ คำสั่งดูโพยถูกของสมาชิกเฉพาะเจาะจง ใช้ได้เฉพาะแอดมิน/เจ้ามือ/ผู้จัดการ เท่านั้นค่ะ\n💡 หากต้องการดูโพยถูกของตัวเอง พิมพ์ /โพย ถูก`);
                continue;
              }

              // Admin querying a specific member: Resolve target profile FIRST before fetching submissions
              let targetProfile: any = null;
              if (isWinningMemberQuery && targetMemberId && isAuthorized) {
                const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(targetMemberId);
                let targetQuery = supabase.from('profiles').select('id, full_name, member_code');
                if (isUuid) {
                  targetQuery = targetQuery.eq('id', targetMemberId);
                } else {
                  targetQuery = targetQuery.eq('member_code', targetMemberId);
                }
                const { data: foundProfile } = await targetQuery.maybeSingle();
                if (foundProfile) {
                  targetProfile = foundProfile;
                } else if (!isUuid && listDealerId) {
                  // Fallback to active membership name search when not matched by member_code
                  const { data: dealerMemberships } = await supabase
                    .from('user_dealer_memberships')
                    .select('user_id, profiles:user_id (id, full_name, member_code)')
                    .eq('dealer_id', listDealerId)
                    .eq('status', 'active');
                  const searchLower = targetMemberId.trim().toLowerCase();
                  const nameMatches = (dealerMemberships || [])
                    .map((m: any) => m.profiles)
                    .filter((p: any) => p && (p.full_name || '').toLowerCase().includes(searchLower));
                  if (nameMatches.length === 1) {
                    targetProfile = nameMatches[0];
                  } else if (nameMatches.length > 1) {
                    const namesList = nameMatches.map((p: any) => `- คุณ ${p.full_name || 'ไม่ทราบชื่อ'} (รหัส: ${p.member_code || '-'})`).join('\n');
                    await sendLineReply(replyToken, `⚠️ พบสมาชิกมากกว่า 1 คนที่ตรงกับ "${targetMemberId}":\n${namesList}\nกรุณาระบุรหัสสมาชิกแทนค่ะ`);
                    continue;
                  }
                }
                if (!targetProfile) {
                  await sendLineReply(replyToken, `❌ ไม่พบสมาชิกที่มีรหัสหรือชื่อ "${targetMemberId}" ในระบบค่ะ`);
                  continue;
                }
              }

              // 4. Find the target announced round (by requested date/session if provided, else latest announced)
              let activeRound: any = null;
              let sameDayWinRounds: any[] = [];
              if (requestedWinRoundDate || requestedWinSession) {
                const { data: recentAnnouncedRounds } = await supabase
                  .from('lottery_rounds')
                  .select('*')
                  .eq('dealer_id', listDealerId)
                  .eq('lottery_type', listLotteryType)
                  .eq('is_result_announced', true)
                  .is('dealer_deleted_at', null)
                  .is('audit_locked_at', null)
                  .order('close_time', { ascending: false })
                  .limit(100);

                const targetWinDate = requestedWinRoundDate || getRoundBkkDateStr((recentAnnouncedRounds || [])[0]) || getRoundBkkDateStr({ close_time: new Date().toISOString() })!;
                sameDayWinRounds = findRoundsByDate(recentAnnouncedRounds || [], targetWinDate);
                activeRound = findRoundByDate(recentAnnouncedRounds || [], targetWinDate, requestedWinSession);
                if (!activeRound) {
                  const sessionHint = requestedWinSession ? ` รอบที่ ${requestedWinSession}` : '';
                  await sendLineReply(replyToken, `❌ ไม่พบงวดหวย ${listLotteryType.toUpperCase()} ที่ประกาศผลแล้วของวันที่ ${rawWinDateParam || targetWinDate}${sessionHint}`);
                  continue;
                }
              } else {
                const { data: targetRounds } = await supabase
                  .from('lottery_rounds')
                  .select('*')
                  .eq('dealer_id', listDealerId)
                  .eq('lottery_type', listLotteryType)
                  .eq('is_result_announced', true)
                  .is('dealer_deleted_at', null)
                  .is('audit_locked_at', null)
                  .order('close_time', { ascending: false })
                  .limit(20);

                activeRound = targetRounds?.[0];
                if (!activeRound) {
                  await sendLineReply(replyToken, `❌ หวยประเภท ${listLotteryType.toUpperCase()} ในขณะนี้ยังไม่มีงวดที่ประกาศผลรางวัลค่ะ`);
                  continue;
                }
                const latestWinDate = getRoundBkkDateStr(activeRound);
                if (latestWinDate) {
                  sameDayWinRounds = findRoundsByDate(targetRounds || [], latestWinDate);
                }
              }

              // Determine user filter for query:
              // - Admin querying specific member -> targetProfile.id
              // - Member querying own winning slips -> senderProfile.id
              // - Admin querying all round winners -> null (all members)
              let queryUserId: string | null = null;
              if (targetProfile) {
                queryUserId = targetProfile.id;
              } else if (!isAuthorized) {
                queryUserId = senderProfile.id;
              }

              // 5. Fetch winning submissions with pagination (Domain Rule #2)
              let winningSubs: any[] = [];
              let fetchErr: any = null;
              try {
                winningSubs = await fetchAllWinningSubmissions(
                  activeRound.id,
                  queryUserId,
                  true,
                  targetProfile ? null : winAssistantUidFilter
                );
              } catch (err) {
                fetchErr = err;
              }

              if (fetchErr) {
                console.error("Error fetching winning submissions:", fetchErr);
                await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาดในการดึงข้อมูลใบโพยที่ถูกรางวัล`);
                continue;
              }

              // Fetch user_settings and active number_limits in parallel for member custom payout calculation
              const memberSettingsMap: Record<string, any> = {};
              const relevantUserIds = queryUserId ? [queryUserId] : [...new Set(winningSubs.map((s: any) => s.user_id))];
              const fetchSettingsPromise = (async () => {
                if (relevantUserIds.length === 0) return;
                const roundDealerId = activeRound.dealer_id || listDealerId;
                let settingsQuery = supabase
                  .from('user_settings')
                  .select('*')
                  .in('user_id', relevantUserIds);
                if (roundDealerId) {
                  settingsQuery = settingsQuery.eq('dealer_id', roundDealerId);
                }
                const { data: memberSettings } = await settingsQuery;
                (memberSettings || []).forEach((s: any) => {
                  memberSettingsMap[s.user_id] = s;
                });
              })();

              const [_, roundNumberLimits] = await Promise.all([
                fetchSettingsPromise,
                fetchActiveNumberLimits(activeRound.id)
              ]);

              const roundDateStr = getRoundDisplayDate(activeRound, false);
              const setPrice = activeRound.set_prices?.['4_top'] || 120;

              const calculatePayout = (sub: any) => {
                const amt = Number(sub.amount || 0);
                let win = 0;
                if (sub.bet_type === '4_set' || sub.bet_type === '4_top') {
                  win = (sub.prize_amount != null && Number(sub.prize_amount) > 0) ? Number(sub.prize_amount) : 0;
                } else {
                  win = sub.prize_amount != null ? Number(sub.prize_amount) : 0;
                }
                if (win === 0) {
                  const uSetting = memberSettingsMap[sub.user_id];
                  let memberPrizeSettings = DEFAULT_4_SET_SETTINGS.prizes;
                  const betKey = (activeRound.lottery_type === 'lao' || activeRound.lottery_type === 'hanoi') ? 'lao' : activeRound.lottery_type;
                  if (uSetting?.lottery_settings?.[betKey]?.['4_set']?.prizes) {
                    memberPrizeSettings = uSetting.lottery_settings[betKey]['4_set'].prizes;
                  }
                  const winResult = checkTransferWin(
                    sub.bet_type,
                    sub.numbers,
                    activeRound.winning_numbers,
                    activeRound.lottery_type,
                    amt,
                    setPrice,
                    memberPrizeSettings
                  );
                  if (winResult.wins) {
                    const settingsKey = getBetSettingsKey(sub.bet_type, betKey);
                    const customPayout = uSetting?.lottery_settings?.[betKey]?.[settingsKey]?.payout;
                    win = calculateFallbackSubmissionWin({
                      sub,
                      basePayout: winResult.payout,
                      customPayoutRate: customPayout,
                      numberLimits: roundNumberLimits
                    });
                  }
                }
                return win;
              };

              // Dynamic fallback for /โพยถูก if DB is_winner has not been populated
              if (winningSubs.length === 0 && activeRound.winning_numbers) {
                try {
                  const candidates = await fetchAllWinningSubmissions(activeRound.id, queryUserId, false);
                  if (candidates && candidates.length > 0) {
                    const candidateUserIds = queryUserId ? [queryUserId] : [...new Set(candidates.map((s: any) => s.user_id))];
                    if (candidateUserIds.length > 0 && Object.keys(memberSettingsMap).length === 0) {
                      const roundDealerId = activeRound.dealer_id || listDealerId;
                      let settingsQuery = supabase
                        .from('user_settings')
                        .select('*')
                        .in('user_id', candidateUserIds);
                      if (roundDealerId) {
                        settingsQuery = settingsQuery.eq('dealer_id', roundDealerId);
                      }
                      const { data: memberSettings } = await settingsQuery;
                      (memberSettings || []).forEach((s: any) => {
                        memberSettingsMap[s.user_id] = s;
                      });
                    }
                    winningSubs = candidates.filter((sub: any) => calculatePayout(sub) > 0);
                  }
                } catch (fallbackErr) {
                  console.error("Error in fallback winning candidates:", fallbackErr);
                }
              }

              const isLaoOrHanoi = activeRound.lottery_type === 'lao' || activeRound.lottery_type === 'hanoi';
              const LABELS: Record<string, string> = {
                '2_top': 'บน',
                '2_bottom': 'ล่าง',
                '2_front': 'หน้า',
                '2_center': 'กลาง',
                '2_spread': 'ถ่าง',
                '2_tang': 'ถ่าง',
                '2_run': '2 ตัวลอย',
                '2_teng': 'เต็ง',
                '2_have': 'มี',
                '2_back': 'หลัง',
                '2_front_single': 'หน้า',
                '3_top': isLaoOrHanoi ? 'ตรง' : 'บน',
                '3_tod': 'โต๊ด',
                '3_front': '3 ตัวหน้า',
                '3_back': '3 ตัวหลัง',
                '4_tod': '4 ตัวโต๊ด',
                '4_set': '4 ตัวชุด', '4_a1': '4 ตัว A1', '4_b1': '4 ตัว B1', '4_c1': '4 ตัว C1', '4_small': '4 ตัวเล็ก (ล)', '4_big': '4 ตัวใหญ่ (ญ)',
                '6_top': '6 ตัวบน',
                '4_float': '4 ตัวลอยแพ',
                '5_float': '5 ตัวลอยแพ',
                'run_top': 'ลอยบน',
                'run_bottom': 'ลอยล่าง',
                'pak_top': 'ปักบน',
                'pak_bottom': 'ปักล่าง'
              };

              const isMalayRound = isMalayLotteryType(activeRound.lottery_type);
              const formatShortBillCode = (rawBillId: string) => {
                const s = String(rawBillId || '').trim();
                if (!s || s === '-') return '-';
                if (s.length <= 12) return s.startsWith('#') ? s.toUpperCase() : `#${s.toUpperCase()}`;
                return `#${s.slice(-6).toUpperCase()}`;
              };
              const formatWinLotteryTitle = (lt: string) => {
                if (lt === 'malay_magnum') return 'หวยมาเลย์ Magnum';
                if (lt === 'malay_toto') return 'หวยมาเลย์ Toto';
                if (lt === 'malay_damacai') return 'หวยมาเลย์ Da Ma Cai';
                return (lt || '').toUpperCase();
              };

              // Branch 1: Admin querying a specific member's winning slips
              if (targetProfile) {
                const memberWinningSubs = winningSubs;

                if (memberWinningSubs.length === 0) {
                  const winNumStr = formatWinningNumbersForDisplay(activeRound.winning_numbers, activeRound.lottery_type);
                  await sendLineReply(replyToken, `📭 ในงวดวันที่ ${roundDateStr} (ผลรางวัล: ${winNumStr}) คุณ ${targetProfile.full_name} ยังไม่มีเลขที่ถูกรางวัลค่ะ`);
                  continue;
                }

                const billOrder: string[] = [];
                const billMap = new Map<string, { billId: string; note: string; totalWin: number; entries: Array<{ sub: any; payout: number }>; lines: string[] }>();
                let totalWinningItems = 0;

                memberWinningSubs.forEach((s: any) => {
                  const payout = calculatePayout(s);
                  if (payout <= 0) return;

                  const bid = s.bill_id || '-';
                  if (!billMap.has(bid)) {
                    billMap.set(bid, {
                      billId: bid,
                      note: s.bill_note || '-',
                      totalWin: 0,
                      entries: [],
                      lines: []
                    });
                    billOrder.push(bid);
                  }
                  const b = billMap.get(bid)!;
                  b.totalWin += payout;
                  totalWinningItems++;
                  b.entries.push({ sub: s, payout });

                  if (!isMalayRound) {
                    const label = LABELS[s.bet_type] || s.bet_type;
                    b.lines.push(`- ${s.numbers}=${s.amount} (${label}) [ถูกรางวัล: ฿${payout.toLocaleString('th-TH')}]`);
                  }
                });

                if (billOrder.length === 0) {
                  const winNumStr = formatWinningNumbersForDisplay(activeRound.winning_numbers, activeRound.lottery_type);
                  await sendLineReply(replyToken, `📭 ในงวดวันที่ ${roundDateStr} (ผลรางวัล: ${winNumStr}) คุณ ${targetProfile.full_name} ยังไม่มีเลขที่ถูกรางวัลค่ะ`);
                  continue;
                }

                const lotteryName = formatWinLotteryTitle(activeRound.lottery_type);
                const winNumStr = formatWinningNumbersForDisplay(activeRound.winning_numbers, activeRound.lottery_type);
                let out = `🏆 รายการถูกรางวัลของ คุณ ${targetProfile.full_name}\n`;
                out += `ประเภท: ${lotteryName}\n`;
                out += `งวดวันที่: ${roundDateStr}\n`;
                out += `🎯 ผลรางวัล: ${winNumStr}\n`;
                out += `----------------------\n`;

                let grandTotalWin = 0;
                const memberMalayCfg = memberSettingsMap[targetProfile.id]?.lottery_settings?.malay || {};
                billOrder.forEach((bid) => {
                  const b = billMap.get(bid)!;
                  grandTotalWin += b.totalWin;
                  const billLines = isMalayRound
                    ? formatMalayWinningBillLines(b.entries, activeRound.winning_numbers, memberMalayCfg, LABELS, '- ')
                    : b.lines;
                  out += `📄 ใบโพยเลขที่: ${formatShortBillCode(b.billId)}\n`;
                  if (b.note && b.note !== '-') {
                    out += `โน๊ต: ${b.note}\n`;
                  }
                  out += `เลขที่ถูกรางวัล:\n`;
                  out += billLines.join('\n') + '\n';
                  out += `รวมถูกรางวัลในใบนี้: ฿${b.totalWin.toLocaleString('th-TH')}\n`;
                  out += `----------------------\n`;
                });

                out += `รวมถูกรางวัลทั้งหมด: ${billOrder.length} ใบโพย (${totalWinningItems} รายการ)\n`;
                out += `🏆 ยอดรวมรางวัลรวม: ฿${grandTotalWin.toLocaleString('th-TH')}`;

                const winQuickBase = [
                  '/โพยถูก',
                  targetMemberId || '',
                  rawWinDateParam || ''
                ].filter(Boolean).join(' ');
                const winQuickReply = buildSessionQuickReply(winQuickBase, sameDayWinRounds, activeRound.id);
                await sendLineReply(replyToken, attachQuickReply(splitTextByLimit(out, 4000), winQuickReply));
                continue;
              }

              // Branch 2: Regular member querying own winning slips
              if (!isAuthorized) {
                const billOrder: string[] = [];
                const billMap = new Map<string, { billId: string; note: string; totalWin: number; entries: Array<{ sub: any; payout: number }>; lines: string[] }>();
                let totalWinningItems = 0;

                winningSubs.forEach((s: any) => {
                  const payout = calculatePayout(s);
                  if (payout <= 0) return;

                  const bid = s.bill_id || '-';
                  if (!billMap.has(bid)) {
                    billMap.set(bid, {
                      billId: bid,
                      note: s.bill_note || '-',
                      totalWin: 0,
                      entries: [],
                      lines: []
                    });
                    billOrder.push(bid);
                  }
                  const b = billMap.get(bid)!;
                  b.totalWin += payout;
                  totalWinningItems++;
                  b.entries.push({ sub: s, payout });

                  if (!isMalayRound) {
                    const label = LABELS[s.bet_type] || s.bet_type;
                    b.lines.push(`- ${s.numbers}=${s.amount} (${label}) [ถูกรางวัล: ฿${payout.toLocaleString('th-TH')}]`);
                  }
                });

                if (billOrder.length === 0) {
                  const winNumStr = formatWinningNumbersForDisplay(activeRound.winning_numbers, activeRound.lottery_type);
                  await sendLineReply(replyToken, `📭 ในงวดวันที่ ${roundDateStr} (ผลรางวัล: ${winNumStr}) คุณ ${winDisplaySenderName} ยังไม่มีเลขที่ถูกรางวัลค่ะ`);
                  continue;
                }

                const lotteryName = formatWinLotteryTitle(activeRound.lottery_type);
                const winNumStr = formatWinningNumbersForDisplay(activeRound.winning_numbers, activeRound.lottery_type);
                let out = `🏆 รายการถูกรางวัลของ คุณ ${winDisplaySenderName}\n`;
                out += `ประเภท: ${lotteryName}\n`;
                out += `งวดวันที่: ${roundDateStr}\n`;
                out += `🎯 ผลรางวัล: ${winNumStr}\n`;
                out += `----------------------\n`;

                let grandTotalWin = 0;
                const selfUid = winningSubs[0]?.user_id;
                const selfMalayCfg = (selfUid && memberSettingsMap[selfUid]?.lottery_settings?.malay) || {};
                billOrder.forEach((bid) => {
                  const b = billMap.get(bid)!;
                  grandTotalWin += b.totalWin;
                  const billLines = isMalayRound
                    ? formatMalayWinningBillLines(b.entries, activeRound.winning_numbers, selfMalayCfg, LABELS, '- ')
                    : b.lines;
                  out += `📄 ใบโพยเลขที่: ${formatShortBillCode(b.billId)}\n`;
                  if (b.note && b.note !== '-') {
                    out += `โน๊ต: ${b.note}\n`;
                  }
                  out += `เลขที่ถูกรางวัล:\n`;
                  out += billLines.join('\n') + '\n';
                  out += `รวมถูกรางวัลในใบนี้: ฿${b.totalWin.toLocaleString('th-TH')}\n`;
                  out += `----------------------\n`;
                });

                out += `รวมถูกรางวัลทั้งหมด: ${billOrder.length} ใบโพย (${totalWinningItems} รายการ)\n`;
                out += `🏆 ยอดรวมรางวัลรวม: ฿${grandTotalWin.toLocaleString('th-TH')}`;

                const winQuickBase = [
                  '/โพยถูก',
                  targetMemberId || '',
                  rawWinDateParam || ''
                ].filter(Boolean).join(' ');
                const winQuickReply = buildSessionQuickReply(winQuickBase, sameDayWinRounds, activeRound.id);
                await sendLineReply(replyToken, attachQuickReply(splitTextByLimit(out, 4000), winQuickReply));
                continue;
              } else {
                // Branch 3: Dealer/Manager viewing all members who won in this round
                const winningUserIds = [...new Set(winningSubs.map((s: any) => s.user_id))];
                const userProfileMap = new Map<string, string>();
                if (winningUserIds.length > 0) {
                  const chunkSize = 500;
                  for (let i = 0; i < winningUserIds.length; i += chunkSize) {
                    const chunk = winningUserIds.slice(i, i + chunkSize);
                    const { data: profiles } = await supabase
                      .from('profiles')
                      .select('id, full_name')
                      .in('id', chunk);
                    profiles?.forEach((p: any) => {
                      userProfileMap.set(p.id, p.full_name || 'ไม่ระบุชื่อ');
                    });
                  }
                }

                const userOrder: string[] = [];
                const userMap = new Map<string, {
                  userName: string;
                  totalWin: number;
                  billOrder: string[];
                  billMap: Map<string, { billId: string; note: string; totalWin: number; entries: Array<{ sub: any; payout: number }>; lines: string[] }>
                }>();
                let totalRoundWinningItems = 0;

                winningSubs.forEach((s: any) => {
                  const payout = calculatePayout(s);
                  if (payout <= 0) return;

                  const uid = s.user_id;
                  if (!userMap.has(uid)) {
                    userMap.set(uid, {
                      userName: userProfileMap.get(uid) || 'ไม่ระบุชื่อ',
                      totalWin: 0,
                      billOrder: [],
                      billMap: new Map()
                    });
                    userOrder.push(uid);
                  }

                  const u = userMap.get(uid)!;
                  u.totalWin += payout;
                  totalRoundWinningItems++;

                  const bid = s.bill_id || '-';
                  if (!u.billMap.has(bid)) {
                    u.billMap.set(bid, {
                      billId: bid,
                      note: s.bill_note || '-',
                      totalWin: 0,
                      entries: [],
                      lines: []
                    });
                    u.billOrder.push(bid);
                  }

                  const b = u.billMap.get(bid)!;
                  b.totalWin += payout;
                  b.entries.push({ sub: s, payout });
                  if (!isMalayRound) {
                    const label = LABELS[s.bet_type] || s.bet_type;
                    b.lines.push(`  • ${s.numbers}=${s.amount} (${label}) [฿${payout.toLocaleString('th-TH')}]`);
                  }
                });

                if (userOrder.length === 0) {
                  const winNumStr = formatWinningNumbersForDisplay(activeRound.winning_numbers, activeRound.lottery_type);
                  await sendLineReply(replyToken, `📭 ในงวดวันที่ ${roundDateStr} (ผลรางวัล: ${winNumStr}) ยังไม่มีสมาชิกคนใดถูกรางวัลสำหรับ ${formatWinLotteryTitle(listLotteryType)} ค่ะ`);
                  continue;
                }

                const lotteryName = formatWinLotteryTitle(activeRound.lottery_type);
                const winNumStr = formatWinningNumbersForDisplay(activeRound.winning_numbers, activeRound.lottery_type);
                let out = `🏆 รายงานสมาชิกที่ถูกรางวัล (${lotteryName})\n`;
                out += `งวดวันที่: ${roundDateStr}\n`;
                out += `🎯 ผลรางวัล: ${winNumStr}\n`;
                out += `----------------------\n`;

                let grandTotalWin = 0;
                userOrder.forEach((uid) => {
                  const u = userMap.get(uid)!;
                  grandTotalWin += u.totalWin;
                  const uMalayCfg = memberSettingsMap[uid]?.lottery_settings?.malay || {};
                  out += `👤 คุณ ${u.userName} (รวมถูก: ฿${u.totalWin.toLocaleString('th-TH')})\n`;

                  u.billOrder.forEach((bid) => {
                    const b = u.billMap.get(bid)!;
                    const billLines = isMalayRound
                      ? formatMalayWinningBillLines(b.entries, activeRound.winning_numbers, uMalayCfg, LABELS, '  • ')
                      : b.lines;
                    out += `  📄 โพย: ${formatShortBillCode(b.billId)}\n`;
                    if (b.note && b.note !== '-') {
                      out += `  📝 โน๊ต: ${b.note}\n`;
                    }
                    out += billLines.join('\n') + '\n';
                  });
                  out += `----------------------\n`;
                });

                out += `🏆 ยอดรวมจ่ายรางวัลทั้งหมด: ฿${grandTotalWin.toLocaleString('th-TH')}\n`;
                out += `(รวมถูกรางวัล ${totalRoundWinningItems} รายการ จากสมาชิก ${userOrder.length} ท่าน)`;

                const winQuickBase = [
                  '/โพยถูก',
                  targetMemberId || '',
                  rawWinDateParam || ''
                ].filter(Boolean).join(' ');
                const winQuickReply = buildSessionQuickReply(winQuickBase, sameDayWinRounds, activeRound.id);
                await sendLineReply(replyToken, attachQuickReply(splitTextByLimit(out, 4000), winQuickReply));
                continue;
              }
            }

            if (!billCode) {
              // ─── /โพย (no argument): show ALL of the sender's bills for the active round ───
              let listDealerId = null;
              let listLotteryType = null;
              let hasAccess = false;

              if (groupLink) {
                listDealerId = groupLink.dealer_id;
                listLotteryType = groupLink.lottery_type;
                hasAccess = true;
              } else if (privateSession) {
                listDealerId = privateSession.dealer_id;
                listLotteryType = privateSession.lottery_type;
                hasAccess = true;
              }

              if (!hasAccess) {
                await sendLineReply(replyToken, `❌ กลุ่มนี้ยังไม่ได้ผูกกับเจ้ามือ หรือท่านยังไม่ได้เชื่อมต่อระบบส่งโพยส่วนตัวค่ะ`);
                continue;
              }

              // 2. Identify the sender's linked profile (or assistant mapping)
              let { data: senderProfile } = await supabase
                .from('profiles')
                .select('id, full_name, role')
                .eq('line_user_id', userId)
                .eq('is_active', true)
                .maybeSingle();

              let billAssistantUidFilter: string | null = null;
              let billHideCommission = false;
              let billDisplaySenderName = senderProfile?.full_name || 'สมาชิก';

              if (listDealerId) {
                const isDirectStaffBill = senderProfile?.id === listDealerId || senderProfile?.role === 'superadmin' || senderProfile?.role === 'admin';
                let isManagerBill = false;
                if (!isDirectStaffBill) {
                  const { data: mgrBill } = await supabase
                    .from('line_managers')
                    .select('id')
                    .eq('dealer_id', listDealerId)
                    .eq('line_user_id', userId)
                    .eq('is_active', true)
                    .maybeSingle();
                  isManagerBill = Boolean(mgrBill);
                }

                if (!isDirectStaffBill && !isManagerBill) {
                  if (groupLink && !isPrivateChat && isSinglePrimaryGroup(groupLink)) {
                    const { data: gpBillAsst } = await supabase
                      .from('line_group_assistants')
                      .select('id, assistant_name, can_view_summary, is_active')
                      .eq('line_group_id', groupId)
                      .eq('line_user_id', userId)
                      .maybeSingle();

                    const resolvedBill = resolveSinglePrimarySender({
                      groupLink,
                      senderProfile,
                      senderLineUserId: userId,
                      isStaffOrManager: false,
                      groupAssistant: gpBillAsst as GroupAssistantMeta | null,
                    });

                    if (resolvedBill.mode === 'blocked_assistant') {
                      await sendLineReply(replyToken, `❌ สิทธิ์การใช้งานของคุณในกลุ่มนี้ถูกปิดไว้ชั่วคราวค่ะ`);
                      continue;
                    }
                    if (resolvedBill.mode === 'group_assistant') {
                      if (!resolvedBill.canViewSummary) {
                        await sendLineReply(
                          replyToken,
                          `❌ บัญชีผู้ช่วยคีย์ของคุณยังไม่ได้รับอนุญาตให้ดูรายการใบโพยรวมค่ะ กรุณาแจ้งเจ้ามือเปิดสิทธิ์ในหน้าตั้งค่า LINE Bot`
                        );
                        continue;
                      }
                      const { data: primaryProf } = await supabase
                        .from('profiles')
                        .select('id, full_name, role')
                        .eq('id', resolvedBill.targetProfileId)
                        .eq('is_active', true)
                        .maybeSingle();
                      if (primaryProf) {
                        senderProfile = primaryProf;
                        billAssistantUidFilter = userId;
                        billHideCommission = true;
                        billDisplaySenderName = resolvedBill.assistantDisplayName;
                      }
                    }
                  } else {
                    const { data: billAssistant } = await supabase
                      .from('member_line_assistants')
                      .select('id, profile_id, assistant_name, can_view_summary')
                      .eq('dealer_id', listDealerId)
                      .eq('line_user_id', userId)
                      .eq('is_active', true)
                      .maybeSingle();

                    if (billAssistant) {
                      if (!canAssistantRunCommand(billAssistant, 'summary')) {
                        await sendLineReply(
                          replyToken,
                          `❌ บัญชีผู้ช่วยคีย์ของคุณเปิดสิทธิ์ไว้สำหรับคีย์โพยเท่านั้น หากต้องการดูรายการใบโพยรวมกรุณาแจ้งเจ้ามือเปิดสิทธิ์ให้ค่ะ`
                        );
                        continue;
                      }
                      const { data: primaryProf } = await supabase
                        .from('profiles')
                        .select('id, full_name, role')
                        .eq('id', billAssistant.profile_id)
                        .eq('is_active', true)
                        .maybeSingle();
                      if (primaryProf) {
                        senderProfile = primaryProf;
                        billAssistantUidFilter = userId;
                        billHideCommission = true;
                        billDisplaySenderName = billAssistant.assistant_name || senderProfile?.full_name || 'ผู้ช่วยคีย์';
                      }
                    }
                  }
                }
              }

              if (!senderProfile) {
                await sendLineReply(replyToken, [
                  `❌ คุณยังไม่ได้เชื่อมบัญชี LINE ของคุณกับระบบ Big Lotto\nกรุณานำ LINE User ID ด้านล่างไปใส่ในเมนูโปรไฟล์บนเว็บเพื่อเชื่อมต่อ`,
                  userId
                ]);
                continue;
              }

              // 3. Find the active round for this dealer + lottery type
              const { data: listOpenRounds } = await supabase
                .from('lottery_rounds')
                .select('*')
                .eq('dealer_id', listDealerId)
                .eq('lottery_type', listLotteryType)
                .in('status', ['open', 'closed'])
                .is('dealer_deleted_at', null)
        .is('audit_locked_at', null)
                .order('open_time', { ascending: false });

              const nowList = new Date();
              const listActiveRound = (listOpenRounds || []).find((round: any) => {
                if (!round.is_active) return false;
                return nowList >= new Date(round.open_time);
              });

              if (!listActiveRound) {
                await sendLineReply(replyToken, `❌ ขณะนี้ยังไม่มีงวดหวยประเภท ${listLotteryType.toUpperCase()} ที่เปิดอยู่ค่ะ`);
                continue;
              }

              // 4. Fetch all of this member's submissions in this round
              let mySubs = [];
              try {
                mySubs = await fetchAllSubmissions(listActiveRound.id, senderProfile.id, billAssistantUidFilter);
                mySubs.sort((a: any, b: any) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
              } catch (err) {
                console.error("Failed to fetch myBills submissions:", err);
              }

              if (!mySubs || mySubs.length === 0) {
                await sendLineReply(replyToken, `📭 คุณ ${billDisplaySenderName} ยังไม่มีใบโพยในงวดนี้ค่ะ`);
                continue;
              }

              // 5. Group submissions by bill_id (preserve first-seen order).
              // "รายการซื้อ" counts the number of typed lines, i.e. distinct entry_id groups
              // (each input line shares one entry_id). Legacy rows without entry_id count as 1 each.
              const billOrder: string[] = [];
              const billMap = new Map<string, { billId: string; note: string; lineKeys: Set<string>; total: number; commission: number }>();
              mySubs.forEach((s: any, rowIdx: number) => {
                const bid = s.bill_id || '-';
                if (!billMap.has(bid)) {
                  billMap.set(bid, { billId: bid, note: s.bill_note || '-', lineKeys: new Set<string>(), total: 0, commission: 0 });
                  billOrder.push(bid);
                }
                const b = billMap.get(bid)!;
                b.lineKeys.add(s.entry_id || `__row_${rowIdx}`);
                b.total += Number(s.amount || 0);
                b.commission += Number(s.commission_amount || 0);
              });

              // 6. Build output
              const TYPE_NAMES: Record<string, string> = {
                lao: 'หวยลาว',
                thai: 'หวยไทย',
                hanoi: 'หวยฮานอย',
                stock: 'หวยหุ้น',
                malay_magnum: 'หวยมาเลย์ Magnum',
                malay_toto: 'หวยมาเลย์ Toto',
                malay_damacai: 'หวยมาเลย์ Da Ma Cai',
                yeekee: 'หวยยี่กี'
              };
              const typeName = TYPE_NAMES[listLotteryType] || listLotteryType;
              const formatShortBillCode = (rawBillId: string) => {
                const s = String(rawBillId || '').trim();
                if (!s || s === '-') return '-';
                if (s.length <= 12) return s.startsWith('#') ? s.toUpperCase() : `#${s.toUpperCase()}`;
                return `#${s.slice(-6).toUpperCase()}`;
              };

              let grandTotal = 0;
              let grandCommission = 0;

              let out = `ประเภท: ${typeName}(${listLotteryType.toUpperCase()})\n`;
              out += `งวดวันที่: ${getRoundDisplayDate(listActiveRound, false)}\n`;
              out += `----------------------\n`;

              billOrder.forEach((bid, idx) => {
                const b = billMap.get(bid)!;
                grandTotal += b.total;
                grandCommission += b.commission;
                out += `${idx + 1}. ใบโพยเลขที่: ${formatShortBillCode(b.billId)}\n`;
                out += `บันทึกโน๊ต: ${b.note}\n`;
                out += `รายการซื้อ: ${b.lineKeys.size} รายการ\n`;
                out += `รวมเงิน: ฿${b.total.toLocaleString('th-TH')}\n`;
                out += `----------------------\n`;
              });

              out += `รวมใบโพย: ${billOrder.length} ใบ\n`;
              out += `ยอดรวม: ฿${grandTotal.toLocaleString('th-TH')}`;
              if (!billHideCommission) {
                const remaining = grandTotal - grandCommission;
                out += `\nค่าคอม: ฿${grandCommission.toLocaleString('th-TH')}\n`;
                out += `เหลือส่ง: ฿${remaining.toLocaleString('th-TH')}`;
              }

              await sendLineReply(replyToken, out);
              continue;
            }

            // 1. Find the submissions with this bill_id (including cancelled ones)
            const cleanBillCode = billCode.replace(/^#/, '').trim();
            let { data: subs, error: fetchErr } = await supabase
              .from('submissions')
              .select('id, bill_id, amount, bet_type, numbers, user_id, round_id, entry_id, display_numbers, display_amount, display_bet_type, is_deleted')
              .eq('bill_id', cleanBillCode)
              .order('created_at', { ascending: true })
              .order('id', { ascending: true });

            // Fallback: match short 6-char web/LINE display code (suffix of UUID bill_id)
            if ((!subs || subs.length === 0) && /^[0-9a-f]{6}$/i.test(cleanBillCode)) {
              const { data: suffixMatches, error: suffixErr } = await supabase
                .from('submissions')
                .select('id, bill_id, amount, bet_type, numbers, user_id, round_id, entry_id, display_numbers, display_amount, display_bet_type, is_deleted, created_at')
                .ilike('bill_id', `%${cleanBillCode}`)
                .order('created_at', { ascending: false })
                .limit(200);
              if (!suffixErr && suffixMatches && suffixMatches.length > 0) {
                const latestBillId = suffixMatches[0].bill_id;
                subs = suffixMatches
                  .filter((r: any) => r.bill_id === latestBillId)
                  .reverse();
                fetchErr = null;
              }
            }

            if (fetchErr || !subs || subs.length === 0) {
              await sendLineReply(replyToken, `❌ ไม่พบใบโพยหมายเลข "${billCode}"`);
              continue;
            }

            const userIdOfBill = subs[0].user_id;
            const roundIdOfBill = subs[0].round_id;

            // 2. Fetch user profile and round details
            const [profileRes, roundRes] = await Promise.all([
              supabase.from('profiles').select('full_name').eq('id', userIdOfBill).maybeSingle(),
              supabase.from('lottery_rounds').select('lottery_type, round_date, close_time, dealer_id').eq('id', roundIdOfBill).maybeSingle()
            ]);

            const buyerName = profileRes.data?.full_name || 'Unknown User';
            const roundData = roundRes.data;

            if (!roundData) {
              await sendLineReply(replyToken, `❌ ไม่พบข้อมูลรอบหวยที่เกี่ยวข้องกับใบโพยนี้`);
              continue;
            }

            const targetDealerId = roundData.dealer_id;

            // Fetch owner's user settings to determine bonus
            const { data: ownerSettings } = await supabase
              .from('user_settings')
              .select('lottery_settings')
              .eq('user_id', userIdOfBill)
              .eq('dealer_id', targetDealerId)
              .maybeSingle();

            const getLotteryTypeKeyForOwner = (lotteryType: string) => {
              if (lotteryType === 'thai') return 'thai';
              if (lotteryType === 'lao' || lotteryType === 'hanoi') return 'lao';
              if (lotteryType === 'stock') return 'stock';
              if (isMalayLotteryType(lotteryType)) return 'malay';
              return 'thai';
            };
            const ownerLk = getLotteryTypeKeyForOwner(roundData.lottery_type);
            const ownerTabSettings = ownerSettings?.lottery_settings?.[ownerLk];
            const isOwnerBonusEnabled = !!ownerTabSettings?.bonusEnabled;

            const isLaoOrHanoiForOwner = ['lao', 'hanoi'].includes(ownerLk);
            const REVERSE_LAO_MAP_OWNER: Record<string, string> = { '3_straight': '3_top', '3_tod_single': '3_tod' };
            const ownerBetTypeBonus: Record<string, number> = {};
            if (isOwnerBonusEnabled && ownerTabSettings) {
              Object.entries(ownerTabSettings).forEach(([key, val]) => {
                if (key === 'bonusEnabled' || key === '4_set' || typeof val !== 'object') return;
                const typedVal = val as { bonus?: number };
                if (typedVal.bonus && typedVal.bonus > 0) {
                  ownerBetTypeBonus[key] = typedVal.bonus;
                  if (isLaoOrHanoiForOwner && REVERSE_LAO_MAP_OWNER[key]) {
                    ownerBetTypeBonus[REVERSE_LAO_MAP_OWNER[key]] = typedVal.bonus;
                  }
                }
              });
            }

            // 3. Verify sender authorization
            const { data: senderProfile } = await supabase
              .from('profiles')
              .select('id, role')
              .eq('line_user_id', userId)
              .maybeSingle();

            let isAuthorized = false;
            if (senderProfile) {
              if (senderProfile.id === targetDealerId || senderProfile.id === userIdOfBill) {
                isAuthorized = true;
              } else {
                const { data: membership } = await supabase
                  .from('user_dealer_memberships')
                  .select('id')
                  .eq('user_id', senderProfile.id)
                  .eq('dealer_id', targetDealerId)
                  .eq('status', 'active')
                  .maybeSingle();
                if (membership) {
                  isAuthorized = true;
                }
              }
            }

            if (!isAuthorized && targetDealerId) {
              const { data: manager } = await supabase
                .from('line_managers')
                .select('id')
                .eq('dealer_id', targetDealerId)
                .eq('line_user_id', userId)
                .eq('is_active', true)
                .maybeSingle();
              if (manager) {
                isAuthorized = true;
              }
            }

            if (!isAuthorized) {
              await sendLineReply(replyToken, `❌ คุณไม่มีสิทธิ์เข้าดูรายละเอียดใบโพยนี้`);
              continue;
            }

            // 4. Format and reply with the list of purchases grouped by entry_id
            const isLaoOrHanoi = roundData.lottery_type === 'lao' || roundData.lottery_type === 'hanoi';
            const LABELS = {
              '2_top': 'บน',
              '2_bottom': 'ล่าง',
              '2_front': 'หน้า',
              '2_center': 'กลาง',
              '2_spread': 'ถ่าง',
              '2_tang': 'ถ่าง',
              '2_run': '2 ตัวลอย',
              '2_teng': 'เต็ง',
              '2_have': 'มี',
              '2_back': 'หลัง',
              '2_front_single': 'หน้า',
              '3_top': isLaoOrHanoi ? 'ตรง' : 'บน',
              '3_tod': 'โต๊ด',
              '3_front': '3 ตัวหน้า',
              '3_back': '3 ตัวหลัง',
              '4_tod': '4 ตัวโต๊ด',
              '4_set': '4 ตัวชุด', '4_a1': '4 ตัว A1', '4_b1': '4 ตัว B1', '4_c1': '4 ตัว C1', '4_small': '4 ตัวเล็ก (ล)', '4_big': '4 ตัวใหญ่ (ญ)',
              '6_top': '6 ตัวบน',
              '4_float': '4 ตัวลอยแพ',
              '5_float': '5 ตัวลอยแพ',
              'run_top': 'ลอยบน',
              'run_bottom': 'ลอยล่าง'
            };

            // Grouping algorithm
            const formattedLines = [];
            let totalAmount = 0;
            let totalBaseAmount = 0;

            const getBaseAmountForSub = (sub: any) => {
              let base = Number(sub.amount || 0);
              const displayAmtStr = typeof sub.display_amount === 'string' ? sub.display_amount : String(sub.display_amount || '');
              const hasBonusOnTag = displayAmtStr.includes('\u200B');
              const hasBonusOffTag = displayAmtStr.includes('\u200C');
              
              if (hasBonusOffTag) return base;
              
              const shouldApplyReverseMath = hasBonusOnTag || (!hasBonusOnTag && !hasBonusOffTag);
              if (shouldApplyReverseMath) {
                const bt = sub.bet_type;
                if (bt !== '4_set') {
                  const bonusPct = ownerBetTypeBonus[bt] || 0;
                  if (bonusPct > 0) {
                    base = Math.round(Number(sub.amount || 0) / (1 + bonusPct / 100));
                  }
                }
              }
              return base;
            };

            // Separate items by whether they have entry_id
            const withEntryId = subs.filter(s => s.entry_id);
            const withoutEntryId = subs.filter(s => !s.entry_id);

            // Process items with entry_id
            const entryGroups = new Map();
            withEntryId.forEach(s => {
              const gid = s.entry_id;
              if (!entryGroups.has(gid)) {
                entryGroups.set(gid, []);
              }
              entryGroups.get(gid).push(s);
            });

            entryGroups.forEach((group) => {
              const first = group[0];
              const count = group.length;
              const activeGroup = group.filter((s: any) => !s.is_deleted);
              const groupSum = activeGroup.reduce((sum: number, s: any) => sum + Number(s.amount || 0), 0);
              const groupBaseSum = activeGroup.reduce((sum: number, s: any) => sum + getBaseAmountForSub(s), 0);
              totalAmount += groupSum;
              totalBaseAmount += groupBaseSum;

              let disp = first.display_numbers;
              if (!disp) {
                const numStr = first.numbers || '';
                const betTypeStr = first.bet_type || '';
                const len = numStr.length;
                if (len === 2 && count === 2 && betTypeStr.startsWith('2_')) {
                  const label = betTypeStr === '2_top' ? 'บนกลับ' : 'ล่างกลับ';
                  disp = `${numStr}=${first.amount}*${first.amount} ${label}`;
                } else if (len === 3 && count > 1 && betTypeStr === '3_top') {
                  disp = `${numStr}=${first.amount}*${count} คูณชุด`;
                } else {
                  const label = LABELS[betTypeStr] || betTypeStr;
                  disp = `${numStr}=${first.amount} ${label}`;
                }
              }

              const alreadyHasCountSuffix = /\(\d+\)\s*$/.test(disp);
              const countSuffix = (count > 1 && !alreadyHasCountSuffix) ? ` (${count})` : '';
              const isGroupAllCancelled = group.length > 0 && group.every((s: any) => s.is_deleted);
              const lineText = `${disp}${countSuffix}`;
              formattedLines.push(isGroupAllCancelled ? `~${lineText}~ [🚫 ยกเลิก]` : lineText);
            });

            // Process items without entry_id (historical/fallback grouping)
            const visited = new Set();
            for (let i = 0; i < withoutEntryId.length; i++) {
              if (visited.has(i)) continue;
              const current = withoutEntryId[i];
              const numStr = current.numbers || '';
              const betTypeStr = current.bet_type || '';
              const len = numStr.length;

              // A. 3-digit permutation grouping
              if (len === 3 && betTypeStr === '3_top') {
                const group = [current];
                visited.add(i);
                const currentSorted = numStr.split('').sort().join('');

                for (let j = i + 1; j < withoutEntryId.length; j++) {
                  if (visited.has(j)) continue;
                  const other = withoutEntryId[j];
                  const otherNumStr = other.numbers || '';
                  if (otherNumStr.length === 3 && other.bet_type === '3_top' && other.amount === current.amount) {
                    const otherSorted = otherNumStr.split('').sort().join('');
                    if (currentSorted === otherSorted) {
                      group.push(other);
                      visited.add(j);
                    }
                  }
                }

                const activeGroup = group.filter((s: any) => !s.is_deleted);
                const groupSum = activeGroup.reduce((sum: number, s: any) => sum + Number(s.amount || 0), 0);
                const groupBaseSum = activeGroup.reduce((sum: number, s: any) => sum + getBaseAmountForSub(s), 0);
                totalAmount += groupSum;
                totalBaseAmount += groupBaseSum;
                const isGroupAllCancelled = group.length > 0 && group.every((s: any) => s.is_deleted);

                if (group.length > 1) {
                  const count = group.length;
                  const lineText = `${numStr}=${current.amount}*${count} คูณชุด (${count})`;
                  formattedLines.push(isGroupAllCancelled ? `~${lineText}~ [🚫 ยกเลิก]` : lineText);
                } else {
                  const lineText = `${numStr}=${current.amount} ${isLaoOrHanoi ? 'ตรง' : 'บน'}`;
                  formattedLines.push(isGroupAllCancelled ? `~${lineText}~ [🚫 ยกเลิก]` : lineText);
                }
              }
              // B. 2-digit reverse grouping
              else if (len === 2 && (betTypeStr === '2_top' || betTypeStr === '2_bottom')) {
                const group = [current];
                visited.add(i);
                const reversed = numStr.split('').reverse().join('');

                if (reversed !== numStr) {
                  for (let j = i + 1; j < withoutEntryId.length; j++) {
                    if (visited.has(j)) continue;
                    const other = withoutEntryId[j];
                    const otherNumStr = other.numbers || '';
                    if (otherNumStr.length === 2 && other.bet_type === current.bet_type && other.amount === current.amount && otherNumStr === reversed) {
                      group.push(other);
                      visited.add(j);
                      break;
                    }
                  }
                }

                const activeGroup = group.filter((s: any) => !s.is_deleted);
                const groupSum = activeGroup.reduce((sum: number, s: any) => sum + Number(s.amount || 0), 0);
                const groupBaseSum = activeGroup.reduce((sum: number, s: any) => sum + getBaseAmountForSub(s), 0);
                totalAmount += groupSum;
                totalBaseAmount += groupBaseSum;
                const isGroupAllCancelled = group.length > 0 && group.every((s: any) => s.is_deleted);

                if (group.length > 1) {
                  const label = betTypeStr === '2_top' ? 'บนกลับ' : 'ล่างกลับ';
                  const lineText = `${numStr}=${current.amount}*${current.amount} ${label} (${group.length})`;
                  formattedLines.push(isGroupAllCancelled ? `~${lineText}~ [🚫 ยกเลิก]` : lineText);
                } else {
                  const label = betTypeStr === '2_top' ? 'บน' : 'ล่าง';
                  const lineText = `${numStr}=${current.amount} ${label}`;
                  formattedLines.push(isGroupAllCancelled ? `~${lineText}~ [🚫 ยกเลิก]` : lineText);
                }
              }
              // C. Other items (singles, double 2-digits like 77, 4-digits, runners, etc.)
              else {
                visited.add(i);
                if (!current.is_deleted) {
                  totalAmount += Number(current.amount || 0);
                  totalBaseAmount += getBaseAmountForSub(current);
                }
                const label = LABELS[betTypeStr] || betTypeStr;
                const lineText = `${numStr}=${current.amount} ${label}`;
                formattedLines.push(current.is_deleted ? `~${lineText}~ [🚫 ยกเลิก]` : lineText);
              }
            }

            const isBillAllCancelled = subs.length > 0 && subs.every((s: any) => s.is_deleted);
            let summaryText = `📄 ใบโพย: ${billCode}${isBillAllCancelled ? ' 🚫 [ยกเลิกแล้ว]' : ''}\n`;
            summaryText += `ประเภท: ${roundData.lottery_type.toUpperCase()}\n`;
            summaryText += `งวดวันที่: ${getRoundDisplayDate(roundData, false)}\n`;
            summaryText += `ผู้ซื้อ: คุณ ${buyerName}\n`;
            summaryText += `จำนวนรายการ: ${subs.length}\n`;
            summaryText += `--------------------------\n`;

            summaryText += formattedLines.join('\n') + '\n';

            const totalBonusAmount = totalAmount - totalBaseAmount;
            summaryText += `--------------------------\n`;
            if (totalBonusAmount > 0) {
              summaryText += `💰 ยอดแทง: ฿${totalBaseAmount.toLocaleString('th-TH')}\n`;
              summaryText += `🎁 ยอดแถม: ฿${totalBonusAmount.toLocaleString('th-TH')}`;
            } else {
              summaryText += `💰 ยอดรวม: ฿${totalAmount.toLocaleString('th-TH')}`;
            }

            await sendLineReply(replyToken, summaryText);
          } catch (err) {
            console.error("Error handling /โพย command:", err);
            await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาดในการดึงข้อมูลใบโพย:\n${err.message}\n${err.stack || ''}`);
          }
          continue;
        }

// ─── NORMAL MESSAGE (Check if in a bound group or have a private session for processing bets) ───
        if (!groupLink && !privateSession) {
          // Message not in a registered group and no active private session, ignore it
          continue;
        }

        // Auto-heal group name if empty or missing (only if groupLink exists)
        if (groupLink && !groupLink.group_name && groupId.startsWith('C')) {
          const fetchedName = await fetchGroupName(groupId);
          if (fetchedName) {
            await supabase
              .from('line_groups')
              .update({ group_name: fetchedName })
              .eq('id', groupLink.id);
            groupLink.group_name = fetchedName; // update local object reference
          }
        }

        const dealerId = activeDealerId;
        const lotteryType = groupLink ? groupLink.lottery_type : privateSession.lottery_type;

        console.log(`[LINE BOT MSG] Found session for target dealerId: ${dealerId}`);

        const isSinglePrimaryMsg = Boolean(groupLink && !isPrivateChat && isSinglePrimaryGroup(groupLink));
        const shouldPreloadPrimaryProfile = Boolean(isSinglePrimaryMsg && groupLink?.primary_profile_id);

        // Verify sender profile, group membership, manager, mode-specific assistant mapping, and group primary profile in a single parallel batch
        const [profileRes, memberRecordRes, managerRecordRes, assistantQueryRes, preloadedPrimaryRes] = await Promise.all([
          supabase
            .from('profiles')
            .select('id, full_name, is_active, role, line_poy_display, admin_poy_display, member_code')
            .eq('line_user_id', userId)
            .eq('is_active', true)
            .maybeSingle(),
          supabase
            .from('line_group_members')
            .select('poy_display, admin_poy_display, display_name')
            .eq('line_group_id', groupId)
            .eq('line_user_id', userId)
            .maybeSingle(),
          dealerId
            ? supabase
                .from('line_managers')
                .select('id')
                .eq('dealer_id', dealerId)
                .eq('line_user_id', userId)
                .eq('is_active', true)
                .maybeSingle()
            : Promise.resolve({ data: null, error: null }),
          dealerId
            ? (isSinglePrimaryMsg
                ? supabase
                    .from('line_group_assistants')
                    .select('id, line_group_id, dealer_id, line_user_id, assistant_name, source_profile_id, can_view_summary, is_active')
                    .eq('line_group_id', groupId)
                    .eq('line_user_id', userId)
                    .maybeSingle()
                : supabase
                    .from('member_line_assistants')
                    .select('id, profile_id, assistant_name, can_view_summary')
                    .eq('dealer_id', dealerId)
                    .eq('line_user_id', userId)
                    .eq('is_active', true)
                    .maybeSingle())
            : Promise.resolve({ data: null, error: null }),
          shouldPreloadPrimaryProfile
            ? supabase
                .from('profiles')
                .select('id, full_name, is_active, role, line_poy_display, admin_poy_display, member_code')
                .eq('id', groupLink.primary_profile_id)
                .eq('is_active', true)
                .maybeSingle()
            : Promise.resolve({ data: null, error: null })
        ]);

        let profile = profileRes.data;
        const senderProfile = profile;
        const memberRecord = memberRecordRes.data;
        const managerRecord = managerRecordRes.data;
        const managerErr = managerRecordRes.error;
        const groupAssistant = !isSinglePrimaryMsg ? assistantQueryRes.data : null;
        const groupPrimaryAssistant = (isSinglePrimaryMsg ? assistantQueryRes.data : null) as GroupAssistantMeta | null;
        const preloadedPrimaryProfile = preloadedPrimaryRes.data;

        const isDealer = senderProfile?.role === 'dealer';
        const isAdmin = senderProfile?.role === 'superadmin' || senderProfile?.role === 'admin';
        const isManager = !!managerRecord;
        const isStaffMember = isDealer || isAdmin || isManager;

        // Intercept interactive member onboarding responses in bound groups
        // Skip entirely for single_primary groups that already have primary_profile_id (no onboarding flow needed)
        if (groupLink && !isPrivateChat && (!profile || isStaffMember) && (!isSinglePrimaryMsg || !groupLink.primary_profile_id)) {
          const { data: pendingStates } = await supabase
            .from('line_group_onboarding_states')
            .select('*')
            .eq('line_group_id', groupId)
            .eq('status', 'pending')
            .order('updated_at', { ascending: false });

          const matchedState = selectMatchingOnboardingState({
            states: (pendingStates || []) as OnboardingStateRecord[],
            userId,
            isStaff: isStaffMember,
            text,
          });

          if (matchedState) {
            const disableAutoReg = groupLink.disable_auto_register === true;
            const textAction = normalizeOnboardingChoiceText(text);
            if (textAction) {
              await handleOnboardingAction({
                action: textAction,
                stateRow: matchedState,
                actorUid: userId,
                replyToken,
                disableAutoRegister: disableAutoReg,
              });
            } else {
              await processOnboardingTextResponse({
                stateRow: matchedState,
                text,
                replyToken,
                groupId,
                sourceType,
                disableAutoRegister: disableAutoReg,
              });
            }
            continue;
          }

          // If unbound user hasn't picked an option yet, re-prompt them with Flex + Quick Reply card (only in legacy multi_member mode)
          const ownPendingChoice = (pendingStates || []).find(
            (s: any) =>
              s.status === 'pending' &&
              s.target_line_user_id === userId &&
              s.step === 'pending_choice' &&
              (!s.expires_at || new Date(s.expires_at) > new Date())
          );
          if (!profile && ownPendingChoice && !isSinglePrimaryGroup(groupLink)) {
            await sendLineReply(
              replyToken,
              buildOnboardingChoiceMessage({
                displayName: ownPendingChoice.display_name,
                targetUid: userId,
                disableAutoRegister: groupLink.disable_auto_register === true,
              }),
              groupId
            );
            continue;
          }

          // For unregistered users who were already in the group before /bind (no memberJoined fired),
          // automatically start single_primary email registration when they first message in the group.
          if (
            shouldAutoStartSinglePrimaryEmailOnboarding({
              groupLink,
              isPrivateChat,
              hasSenderProfile: Boolean(profile),
              isStaffOrManager: isStaffMember,
            })
          ) {
            const lineProf = await fetchLineUserProfile(groupId, userId, sourceType || 'group');
            const newMemberDisplayName = lineProf?.displayName || memberRecord?.display_name || 'คุณสมาชิกใหม่';
            const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();

            const { error: autoStateErr } = await supabase
              .from('line_group_onboarding_states')
              .upsert({
                line_group_id: groupId,
                dealer_id: dealerId,
                target_line_user_id: userId,
                display_name: newMemberDisplayName,
                step: 'awaiting_email',
                status: 'pending',
                disable_auto_register: false,
                initiated_by_line_user_id: userId,
                expires_at: expiresAt,
                updated_at: new Date().toISOString()
              }, { onConflict: 'line_group_id,target_line_user_id' });

            if (autoStateErr) {
              console.error(`Error auto-starting single-primary onboarding on message for ${userId}:`, autoStateErr);
            }

            upsertGroupMember(groupId, userId, sourceType || 'group', newMemberDisplayName, null).catch(err => {
              console.error(`Error background upserting unbound member ${userId} in group ${groupId}:`, err);
            });

            await sendLineReply(
              replyToken,
              buildSinglePrimaryNeedEmailMessage({
                displayName: newMemberDisplayName,
                targetUid: userId,
              }),
              groupId
            );
            continue;
          }
        }

        // Resolve single_primary group role or fallback to legacy assistant override
        let singlePrimaryAssistantMeta: {
          assistantDisplayName: string;
          hasOwnPrimaryProfile: boolean;
        } | null = null;

        if (groupLink && !isPrivateChat && isSinglePrimaryGroup(groupLink)) {
          const resolvedMsgSender = resolveSinglePrimarySender({
            groupLink,
            senderProfile,
            senderLineUserId: userId,
            isStaffOrManager: isStaffMember,
            groupAssistant: groupPrimaryAssistant,
            fallbackDisplayName: memberRecord?.display_name,
          });

          if (resolvedMsgSender.mode === 'blocked_assistant') {
            const checkParsed = parseMultiLinePaste(text, lotteryType, {
              x_separator_behavior: xSeparatorBehavior,
              hyphen_separator_behavior: hyphenSeparatorBehavior,
              three_digit_perm_mode: threeDigitPermMode,
              asterisk_separator_behavior: asteriskSeparatorBehavior
            });
            if (checkParsed.length > 0) {
              await sendLineReply(replyToken, `❌ สิทธิ์การคีย์ข้อมูลของคุณในกลุ่มนี้ถูกปิดไว้ชั่วคราว กรุณาติดต่อเจ้ามือหรือผู้ดูแลค่ะ`);
            }
            continue;
          }

          if (resolvedMsgSender.mode === 'group_assistant') {
            const targetProfile = (preloadedPrimaryProfile && preloadedPrimaryProfile.id === resolvedMsgSender.targetProfileId)
              ? preloadedPrimaryProfile
              : (await supabase
                  .from('profiles')
                  .select('id, full_name, is_active, role, line_poy_display, admin_poy_display, member_code')
                  .eq('id', resolvedMsgSender.targetProfileId)
                  .eq('is_active', true)
                  .maybeSingle()).data;
            if (targetProfile) {
              profile = targetProfile;
              singlePrimaryAssistantMeta = {
                assistantDisplayName: resolvedMsgSender.assistantDisplayName,
                hasOwnPrimaryProfile: resolvedMsgSender.hasOwnPrimaryProfile,
              };
              // Auto-register in line_group_assistants if they entered before bot or were not recorded yet
              if (!groupPrimaryAssistant) {
                supabase
                  .from('line_group_assistants')
                  .upsert({
                    line_group_id: groupId,
                    dealer_id: dealerId,
                    line_user_id: userId,
                    assistant_name: resolvedMsgSender.assistantDisplayName,
                    source_profile_id: senderProfile?.id || null,
                    can_view_summary: false,
                    is_active: true,
                  }, { onConflict: 'line_group_id,line_user_id', ignoreDuplicates: true })
                  .then(({ error: asstUpsertErr }) => {
                    if (asstUpsertErr) {
                      console.error('Error auto-upserting line_group_assistants on message:', asstUpsertErr);
                    }
                  });
              }
            }
          }
        } else if (groupAssistant && !isDealer && !isAdmin && !isManager) {
          const { data: targetProfile } = await supabase
            .from('profiles')
            .select('id, full_name, is_active, role, line_poy_display, admin_poy_display, member_code')
            .eq('id', groupAssistant.profile_id)
            .eq('is_active', true)
            .maybeSingle();
          if (targetProfile) {
            profile = targetProfile;
          }
        } else if (privateSession && privateSession.is_assistant) {
          const { data: targetProfile } = await supabase
            .from('profiles')
            .select('id, full_name, is_active, role, line_poy_display, admin_poy_display, member_code')
            .eq('id', privateSession.target_user_id)
            .eq('is_active', true)
            .maybeSingle();
          if (targetProfile) {
            profile = targetProfile;
          }
        }

        const groupMemberPoy = memberRecord?.poy_display || null;
        const groupMemberAdminPoy = memberRecord?.admin_poy_display || 'normal';
        const globalPoy = groupLink?.poy_display || 'normal';

        let senderPoyDisplay = groupMemberPoy || 'full';

        console.log(`[LINE BOT MSG] managerRecord lookup result:`, { managerRecord, managerErr, hasGroupAssistant: !!groupAssistant });

        // If the user has NOT bound their ID and is not staff or manager
        if (!profile && !isDealer && !isAdmin && !isManager) {
          // Display their LINE User ID every time they perform any activity (send any message)
          await sendLineReply(replyToken, [
            `❌ คุณยังไม่ได้เชื่อมบัญชี LINE ของคุณกับระบบ Big Lotto\nกรุณานำ LINE User ID ด้านล่างไปใส่ในเมนูโปรไฟล์บนเว็บเพื่อเชื่อมต่อ \nหรือแจ้ง admin เพื่อช่วยเหลือในการเชื่อมต่อ`,
            userId
          ]);
          continue;
        }

        let parsedBets: ParsedBet[] = [];
        if (isMalayLotteryType(lotteryType)) {
          const { malayBets, remainingText, errors: malayErrors } = extractMalay4DLines(text);
          const regularBets = remainingText
            ? parseMultiLinePaste(remainingText, 'lao', {
                x_separator_behavior: xSeparatorBehavior,
                hyphen_separator_behavior: hyphenSeparatorBehavior,
                three_digit_perm_mode: threeDigitPermMode,
                asterisk_separator_behavior: asteriskSeparatorBehavior
              })
            : [];
          parsedBets = [
            ...malayBets.map(mb => ({
              betType: mb.bet_type,
              numbers: mb.numbers,
              amount: mb.amount,
              formattedLine: mb.formattedLine,
              typeLabel: mb.typeLabel,
              malayGroupKey: mb.groupKey
            } as unknown as ParsedBet)),
            ...regularBets
          ];
          if (malayErrors.length > 0 && parsedBets.length === 0) {
            await sendLineReply(replyToken, `❌ ${malayErrors.join('\n')}`);
            continue;
          }
        } else {
          parsedBets = parseMultiLinePaste(text, lotteryType, {
            x_separator_behavior: xSeparatorBehavior,
            hyphen_separator_behavior: hyphenSeparatorBehavior,
            three_digit_perm_mode: threeDigitPermMode,
            asterisk_separator_behavior: asteriskSeparatorBehavior
          });
        }
        const isStaffSender = isDealer || isAdmin || isManager;
        let originalSenderId = profile?.id || null;

        if (isStaffSender && groupLink) {
          if (parsedBets.length > 0) {
            const targetRepId = resolveStaffRepresentativeProfileId(groupLink);
            // Check if group settings allow staff betting and have a valid target member (forced primary for single_primary)
            if (!groupLink.allow_staff_bet || !targetRepId) {
              if (groupLink.allow_staff_bet && isSinglePrimaryGroup(groupLink) && !groupLink.primary_profile_id) {
                await sendLineReply(replyToken, `⚠️ กลุ่มนี้เปิด "ส่งเลขแทน" แล้ว แต่ยังไม่ได้ตั้งค่าบัญชีหลักของกลุ่ม กรุณาเลือกบัญชีหลักในหน้าตั้งค่า LINE Bot ก่อนค่ะ`);
              } else {
                await sendLineReply(replyToken, `❌ คุณไม่มีสิทธิ์ ซื้อเลข(แทง)ในกลุ่มนี้`);
              }
              continue;
            }

            // Reuse preloaded primary profile if already fetched in parallel batch
            const repProfile = (preloadedPrimaryProfile && preloadedPrimaryProfile.id === targetRepId)
              ? preloadedPrimaryProfile
              : (await supabase
                  .from('profiles')
                  .select('id, full_name, role, is_active, line_poy_display, admin_poy_display')
                  .eq('id', targetRepId)
                  .eq('is_active', true)
                  .maybeSingle()).data;

            if (!repProfile) {
              await sendLineReply(replyToken, `❌ ไม่พบหรือไม่สามารถใช้งานบัญชีสมาชิกตัวแทนที่เจ้ามือตั้งค่าไว้ได้`);
              continue;
            }

            // Override profile with the representative profile for the bet process
            profile = repProfile;
          } else {
            // It's not a bet format, ignore
            continue;
          }
        } else {
          // For linked members, check if the text contains a bet. If not, ignore silently
          if (parsedBets.length === 0) {
            // Random chat message, ignore it
            continue;
          }

          // Check if bets are allowed for members
          if (groupLink && groupLink.member_permissions?.bet === false) {
            await sendLineReply(replyToken, `❌ ดีลเลอร์ปิดการรับยอดแทงผ่านแชท LINE ในกลุ่มนี้สำหรับสมาชิกทั่วไป`);
            continue;
          }
        }

        // Re-evaluate senderPoyDisplay based on active profile/membership and sender role
        const finalPoyDisplay = resolveGroupPoyDisplay({ groupLink, memberRecord });
        if (groupLink) {
          const logMsg = `[LINE BOT RENDER POY] groupId=${groupId}, userId=${userId}, isStaffSender=${isStaffSender}, gDisplay=${groupLink.poy_display || 'open'}, gFormat=${groupLink.poy_format || 'full'}, dGlobal=${groupLink.dealer_poy_display || 'normal'}, groupMemberAdminPoy=${groupMemberAdminPoy}, finalPoyDisplay=${finalPoyDisplay}`;
          console.log(logMsg);
          debugInfo = logMsg;
        }
        senderPoyDisplay = finalPoyDisplay;

        const submittedById = originalSenderId || (profile ? profile.id : null);

        // Batch 2: Parallelize membership, open rounds, user settings, and dealer credit lookups
        const [
          membershipRes,
          openRoundsRes,
          userSettingsRes,
          dealerSubRes,
          dealerCreditRes
        ] = await Promise.all([
          supabase
            .from('user_dealer_memberships')
            .select('id, status')
            .eq('user_id', profile.id)
            .eq('dealer_id', dealerId)
            .maybeSingle(),
          supabase
            .from('lottery_rounds')
            .select('*')
            .eq('dealer_id', dealerId)
            .eq('lottery_type', lotteryType)
            .in('status', ['open', 'closed', 'announced'])
            .is('dealer_deleted_at', null)
        .is('audit_locked_at', null)
            .order('open_time', { ascending: false }),
          supabase
            .from('user_settings')
            .select('lottery_settings')
            .eq('user_id', profile.id)
            .eq('dealer_id', dealerId)
            .maybeSingle(),
          supabase
            .from('dealer_subscriptions')
            .select(`
              *,
              subscription_packages (
                id,
                billing_model,
                percentage_rate,
                min_amount_before_charge
              )
            `)
            .eq('dealer_id', dealerId)
            .in('status', ['active', 'trial'])
            .order('created_at', { ascending: false })
            .limit(1),
          supabase
            .from('dealer_credits')
            .select('balance, pending_deduction')
            .eq('dealer_id', dealerId)
            .single()
        ]);

        const membership = membershipRes.data;
        const openRounds = openRoundsRes.data;
        const userSettings = userSettingsRes.data;
        const preloadedSubscription = dealerSubRes.data?.[0] || null;
        const preloadedCredit = dealerCreditRes.data || null;

        if ((!membership || membership.status !== 'active') && profile.id !== dealerId) {
          const statusText = membership?.status === 'pending'
            ? 'อยู่ระหว่างรอเจ้ามืออนุมัติค่ะ'
            : 'ไม่มีสิทธิ์ส่งโพยกับเจ้ามือรายนี้ หรือสิทธิ์ของท่านถูกระงับ/ปฏิเสธชั่วคราวค่ะ';
          await sendLineReply(replyToken, `❌ ขออภัยค่ะ คุณ ${profile.full_name} ${statusText}`);
          continue;
        }

        const now = new Date();
        const roundResolution = resolveLineBotBetRound(openRounds, profile.id, now);

        if (roundResolution.kind === 'inactive_notice') {
          await sendLineReply(replyToken, `⏸️ ${roundResolution.message}`);
          continue;
        }

        if (roundResolution.kind === 'none') {
          await sendLineReply(
            replyToken,
            `❌ ขออภัยค่ะ ขณะนี้ยังไม่มีงวดหวยประเภท ${lotteryType.toUpperCase()} เปิดให้ป้อนข้อมูล หรือยังไม่ถึงเวลาเปิดรับแทงตามที่กลุ่มนี้ผูกอยู่ค่ะ`
          );
          continue;
        }

        const activeRound: any = roundResolution.round;

        // Check member-specific deadline / extension
        const {
          hasTempAccess,
          memberEffectiveCloseTime,
          expiredAt
        } = getMemberTempAccessStatus(activeRound, profile.id, now);

        // If member had an individual close time that has already expired
        if (expiredAt) {
          const formattedCloseTime = new Date(expiredAt).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });
          await sendLineReply(
            replyToken,
            `❌ ขออภัยค่ะ สิ้นสุดเวลาส่งเลขของคุณแล้วค่ะ (ปิดรับ ${formattedCloseTime} น.)`
          );
          continue;
        }

        // If round status is closed/announced or past its close time, check temp_open_member_id & temp_open_members
        const closeTime = new Date(activeRound.close_time);
        if (activeRound.status !== 'open' || now >= closeTime) {
          if (!hasTempAccess) {
            await sendLineReply(
              replyToken,
              `หมดเวลารับแทงแล้วนะคะ พบกันใหม่งวดหน้าค่ะ`
            );
            continue;
          }
          // Member has temp access — fall through to allow betting
        }

        const effectiveDealerId = activeRound?.dealer_id || dealerId;

        const returnExcess = !!userSettings?.lottery_settings?.[lotteryType]?.returnExcessOnOverflow;

        // Build betTypeBonus dictionary for applying bonuses
        const getLotteryTypeKey = (lotteryType: string) => {
          if (lotteryType === 'thai') return 'thai';
          if (lotteryType === 'lao' || lotteryType === 'hanoi') return 'lao';
          if (lotteryType === 'stock') return 'stock';
          if (isMalayLotteryType(lotteryType)) return 'malay';
          return 'thai';
        };
        const lk = getLotteryTypeKey(lotteryType);
        const tabSettings = userSettings?.lottery_settings?.[lk];
        const isBonusEnabled = !!tabSettings?.bonusEnabled;

        const isLaoOrHanoiForSettings = ['lao', 'hanoi'].includes(lk);
        const REVERSE_LAO_MAP: Record<string, string> = { '3_straight': '3_top', '3_tod_single': '3_tod' };
        const betTypeBonus: Record<string, number> = {};
        if (isBonusEnabled && tabSettings) {
          Object.entries(tabSettings).forEach(([key, val]) => {
            if (key === 'bonusEnabled' || key === '4_set' || typeof val !== 'object') return;
            const typedVal = val as { bonus?: number };
            if (typedVal.bonus && typedVal.bonus > 0) {
              betTypeBonus[key] = typedVal.bonus;
              if (isLaoOrHanoiForSettings && REVERSE_LAO_MAP[key]) {
                betTypeBonus[REVERSE_LAO_MAP[key]] = typedVal.bonus;
              }
            }
          });
        }

        const isSetBasedLottery = ['lao', 'hanoi'].includes(lotteryType);

        // Calculate total bet amount
        let totalBetAmount = 0;
        const processedInserts = [];

        // Generate a 6-character readable alphanumeric code for the bill_id
        // Excludes easily confused characters: 0, 1, I, O (Base32 format)
        const chars = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
        let billId = "";
        const randomBytes = new Uint8Array(6);
        crypto.getRandomValues(randomBytes);
        for (let i = 0; i < 6; i++) {
          billId += chars[randomBytes[i] % chars.length];
        }

        const baseTimestamp = new Date();
        let insertIndex = 0;
        const buyerNote = extractBuyerNote(text, lotteryType);
        let finalBillNote: string | null = buyerNote || null;
        if (!finalBillNote && !groupLink) {
          let lineDisplayName: string | null = null;
          try {
            const lineProfile = await fetchLineUserProfile(groupId, userId, sourceType);
            if (lineProfile?.displayName) {
              lineDisplayName = lineProfile.displayName;
            }
          } catch (err) {
            console.error("Failed to fetch current LINE display name:", err);
          }
          finalBillNote = lineDisplayName;
        }

        if (singlePrimaryAssistantMeta) {
          let assistantDisplayName = singlePrimaryAssistantMeta.assistantDisplayName;
          if (!assistantDisplayName || assistantDisplayName === 'ผู้ช่วยคีย์') {
            try {
              const lineProfile = await fetchLineUserProfile(groupId, userId, sourceType);
              if (lineProfile?.displayName) {
                assistantDisplayName = lineProfile.displayName;
              }
            } catch (err) {
              console.error("Failed to fetch single_primary assistant LINE display name:", err);
            }
          }
          finalBillNote = formatGroupAssistantBillNote({
            assistantName: assistantDisplayName,
            hasOwnPrimaryProfile: singlePrimaryAssistantMeta.hasOwnPrimaryProfile,
            buyerNote,
          });
        } else if (groupAssistant && !isDealer && !isAdmin && !isManager) {
          let assistantDisplayName = (groupAssistant.assistant_name || '').trim();
          if (!assistantDisplayName) {
            try {
              const lineProfile = await fetchLineUserProfile(groupId, userId, sourceType);
              if (lineProfile?.displayName) {
                assistantDisplayName = lineProfile.displayName;
              }
            } catch (err) {
              console.error("Failed to fetch assistant LINE display name:", err);
            }
          }
          finalBillNote = formatAssistantBillNote(assistantDisplayName || 'ผู้ช่วยคีย์', buyerNote);
        } else if (privateSession && privateSession.is_assistant) {
          if (privateSession.assistant_name) {
            finalBillNote = `ผู้ส่ง: ${privateSession.assistant_name}`;
            if (buyerNote) {
              finalBillNote += ` (${buyerNote})`;
            }
          } else {
            finalBillNote = buyerNote || null;
          }
        }

        // Group bets to fetch commissions
        const malayEntryIdByGroup = new Map<string, string>();
        for (const bet of parsedBets) {
          const malayGroupKey = (bet as any).malayGroupKey as string | undefined;
          let entryId: string;
          if (malayGroupKey) {
            if (!malayEntryIdByGroup.has(malayGroupKey)) {
              malayEntryIdByGroup.set(malayGroupKey, crypto.randomUUID());
            }
            entryId = malayEntryIdByGroup.get(malayGroupKey)!;
          } else {
            entryId = crypto.randomUUID(); // Group ID for all sub-bets of this single input line
          }
          let straightAmt = bet.amount;
          let betType = bet.betType;

          // display variables
          const displayNumbers = bet.formattedLine || bet.numbers;
          let displayAmount = bet.amount.toString();
          let displayBetType = bet.typeLabel;

          // 4 ตัวชุด price calculation
          if (betType === '4_set') {
            const setPrice = activeRound.set_prices?.['4_set'] || activeRound.set_prices?.['4_top'] || 120;
            // amount field from parser represents set count
            const setCount = bet.amount || 1;
            straightAmt = setCount * setPrice;
            displayAmount = `${straightAmt} บาท (${setCount} ชุด)`;
            displayBetType = `4 ตัวชุด`;
          }

          let permsCount = 1;
          if (bet.specialType && (bet.specialType === 'set3' || bet.specialType === 'set6' || bet.specialType.startsWith('set'))) {
            permsCount = getPermutations(bet.numbers).length;
            displayAmount = `${bet.amount} (${permsCount} ชุด)`;
            displayBetType = `คูณชุด ${permsCount}`;
          } else if (bet.specialType === '3xPerm' && bet.amount2) {
            displayAmount = `${bet.amount}*${bet.amount2}`;
            displayBetType = 'คูณชุด';
          } else if (bet.specialType === 'tengTod' && bet.amount2) {
            displayAmount = `${bet.amount}*${bet.amount2}`;
            displayBetType = 'เต็งโต๊ด';
          } else if (bet.specialType === 'reverse' && bet.amount2) {
            displayAmount = `${bet.amount}*${bet.amount2}`;
          }

          // Retrieve commission settings for this specific user (using pre-fetched settings)
          const commInfo = getCommissionInfo(userSettings?.lottery_settings, betType, lotteryType);

          if (bet.specialType && (bet.specialType === 'set3' || bet.specialType === 'set6' || bet.specialType.startsWith('set'))) {
            // คูณชุด - 3 digits
            const perms = getPermutations(bet.numbers);
            const bonusPct = betTypeBonus[betType] || 0;
            const originalAmount = bet.amount;
            const boostedAmt = (betType !== '4_set' && bonusPct > 0) ? Math.round(originalAmount * (1 + bonusPct / 100)) : originalAmount;
            const dispAmt = (betType !== '4_set' && bonusPct > 0) ? boostedAmt.toString() + '\u200B' : originalAmount.toString() + '\u200C';

            const commissionAmount = commInfo.isFixed
              ? commInfo.rate
              : (boostedAmt * commInfo.rate) / 100;

            totalBetAmount += boostedAmt * perms.length;

            perms.forEach((perm) => {
              const timestamp = new Date(baseTimestamp.getTime() + (insertIndex++)).toISOString();
              processedInserts.push({
                entry_id: entryId,
                round_id: activeRound.id,
                user_id: profile.id,
                bill_id: billId,
                bill_note: finalBillNote,
                bet_type: betType,
                numbers: perm,
                amount: boostedAmt,
                commission_rate: commInfo.rate,
                commission_amount: commissionAmount,
                is_deleted: false,
                is_paid: false,
                source: 'user',
                submitted_by: submittedById,
                submitted_by_type: 'user',
                display_numbers: displayNumbers,
                display_amount: dispAmt,
                display_bet_type: displayBetType,
                created_at: timestamp,
                updated_at: timestamp
              });
            });
          } else if (bet.specialType === '3xPerm') {
            // คูณชุด - 4 or 5 digits
            let combos: string[] = [];
            if (bet.numbers.length === 4) {
              combos = getUnique3DigitPermsFrom4(bet.numbers);
            } else if (bet.numbers.length === 5) {
              combos = getUnique3DigitPermsFrom5(bet.numbers);
            }

            const bonusPct = betTypeBonus[betType] || 0;
            const originalAmount = bet.amount;
            const boostedAmt = (betType !== '4_set' && bonusPct > 0) ? Math.round(originalAmount * (1 + bonusPct / 100)) : originalAmount;
            const dispAmt = (betType !== '4_set' && bonusPct > 0) ? boostedAmt.toString() + '\u200B' : originalAmount.toString() + '\u200C';

            const commissionAmount = commInfo.isFixed
              ? commInfo.rate
              : (boostedAmt * commInfo.rate) / 100;

            totalBetAmount += boostedAmt * combos.length;

            combos.forEach((combo) => {
              const timestamp = new Date(baseTimestamp.getTime() + (insertIndex++)).toISOString();
              processedInserts.push({
                entry_id: entryId,
                round_id: activeRound.id,
                user_id: profile.id,
                bill_id: billId,
                bill_note: finalBillNote,
                bet_type: betType,
                numbers: combo,
                amount: boostedAmt,
                commission_rate: commInfo.rate,
                commission_amount: commissionAmount,
                is_deleted: false,
                is_paid: false,
                source: 'user',
                submitted_by: submittedById,
                submitted_by_type: 'user',
                display_numbers: displayNumbers,
                display_amount: dispAmt,
                display_bet_type: displayBetType,
                created_at: timestamp,
                updated_at: timestamp
              });
            });
          } else {
            // Normal straight/single bet (including tengTod and reverse base part)
            const bonusPct = betTypeBonus[betType] || 0;
            const boostedStraightAmt = (betType !== '4_set' && bonusPct > 0) ? Math.round(straightAmt * (1 + bonusPct / 100)) : straightAmt;
            const straightDispAmt = (betType !== '4_set' && bonusPct > 0) ? boostedStraightAmt.toString() + '\u200B' : straightAmt.toString() + '\u200C';

            const commissionAmount = commInfo.isFixed
              ? commInfo.rate * (betType === '4_set' || betType === '4_top' ? bet.amount : 1)
              : (boostedStraightAmt * commInfo.rate) / 100;

            totalBetAmount += boostedStraightAmt;

            const timestamp = new Date(baseTimestamp.getTime() + (insertIndex++)).toISOString();
            processedInserts.push({
              entry_id: entryId,
              round_id: activeRound.id,
              user_id: profile.id,
              bill_id: billId,
              bill_note: finalBillNote,
              bet_type: betType,
              numbers: (betType === '3_tod' || betType === '4_tod') ? bet.numbers.split('').sort().join('') : bet.numbers,
              amount: boostedStraightAmt,
              commission_rate: commInfo.rate,
              commission_amount: commissionAmount,
              is_deleted: false,
              is_paid: false,
              source: 'user',
              submitted_by: submittedById,
              submitted_by_type: 'user',
              display_numbers: displayNumbers,
              display_amount: straightDispAmt,
              display_bet_type: displayBetType,
              created_at: timestamp,
              updated_at: timestamp
            });

            // Special Type - เต็งโต๊ด (3_straight_tod): insert additional tod item
            if (bet.specialType === 'tengTod' && bet.amount2) {
              const todAmt = bet.amount2;
              const sortedNumbers = bet.numbers.split('').sort().join('');
              const todCommInfo = getCommissionInfo(userSettings?.lottery_settings, '3_tod', lotteryType);

              const todBonusPct = betTypeBonus['3_tod'] || 0;
              const boostedTodAmt = todBonusPct > 0 ? Math.round(todAmt * (1 + todBonusPct / 100)) : todAmt;
              const todDispAmt = todBonusPct > 0 ? boostedTodAmt.toString() + '\u200B' : todAmt.toString() + '\u200C';

              const todCommAmt = todCommInfo.isFixed ? todCommInfo.rate : (boostedTodAmt * todCommInfo.rate) / 100;

              totalBetAmount += boostedTodAmt;

              const todTimestamp = new Date(baseTimestamp.getTime() + (insertIndex++)).toISOString();
              processedInserts.push({
                entry_id: entryId,
                round_id: activeRound.id,
                user_id: profile.id,
                bill_id: billId,
                bill_note: finalBillNote,
                bet_type: '3_tod',
                numbers: sortedNumbers,
                amount: boostedTodAmt,
                commission_rate: todCommInfo.rate,
                commission_amount: todCommAmt,
                is_deleted: false,
                is_paid: false,
                source: 'user',
                submitted_by: submittedById,
                submitted_by_type: 'user',
                display_numbers: displayNumbers,
                display_amount: todDispAmt,
                display_bet_type: displayBetType,
                created_at: todTimestamp,
                updated_at: todTimestamp
              });
            }

            // Special Type - กลับ (reverse): insert other unique permuted numbers
            if (bet.specialType === 'reverse' && bet.amount2) {
              const revAmt = bet.amount2;
              const perms = getPermutations(bet.numbers).filter(p => p !== bet.numbers);
              
              const revBonusPct = betTypeBonus[betType] || 0;
              const boostedRevAmt = revBonusPct > 0 ? Math.round(revAmt * (1 + revBonusPct / 100)) : revAmt;
              const revDispAmt = revBonusPct > 0 ? boostedRevAmt.toString() + '\u200B' : revAmt.toString() + '\u200C';

              const revCommInfo = getCommissionInfo(userSettings?.lottery_settings, betType, lotteryType);
              for (const permNum of perms) {
                const revCommAmt = revCommInfo.isFixed ? revCommInfo.rate : (boostedRevAmt * revCommInfo.rate) / 100;

                totalBetAmount += boostedRevAmt;

                const revTimestamp = new Date(baseTimestamp.getTime() + (insertIndex++)).toISOString();
                processedInserts.push({
                  entry_id: entryId,
                  round_id: activeRound.id,
                  user_id: profile.id,
                  bill_id: billId,
                  bill_note: finalBillNote,
                  bet_type: betType,
                  numbers: permNum,
                  amount: boostedRevAmt,
                  commission_rate: revCommInfo.rate,
                  commission_amount: revCommAmt,
                  is_deleted: false,
                  is_paid: false,
                  source: 'user',
                  submitted_by: submittedById,
                  submitted_by_type: 'user',
                  display_numbers: displayNumbers,
                  display_amount: revDispAmt,
                  display_bet_type: displayBetType,
                  created_at: revTimestamp,
                  updated_at: revTimestamp
                });
              }
            }
          }
        }

        // Batch 3: Parallel limits, targeted submissions, and transfers lookups
        const setPrice = activeRound.set_prices?.['4_set'] || activeRound.set_prices?.['4_top'] || 120;
        const numbersBeingBet = Array.from(new Set(processedInserts.map(i => i.numbers)));

        let typeLimitsMap: Record<string, number> = {};
        const typeCloseTimesMap: Record<string, string | null> = {};
        const typeCloseTimeBehaviorsMap: Record<string, string> = {};
        let numberLimits: any[] = [];
        let currentTotals = new Map<string, number>();
        let currentExactSetsMap = new Map<string, number>();
        let current3SetTotalMap = new Map<string, number>();
        let transfersList: any[] = [];

        const [
          typeLimitsRes,
          numberLimitsRes,
          targetedSubsResult,
          transfersRes
        ] = await Promise.all([
          supabase
            .from('type_limits')
            .select('bet_type, max_per_number, close_time, close_time_behavior')
            .eq('round_id', activeRound.id),
          supabase
            .from('number_limits')
            .select('bet_type, numbers, max_amount, is_active, limit_type, payout_percent, include_reversed, reversed_numbers, time_condition')
            .eq('round_id', activeRound.id),
          fetchTargetedSubmissionsTotals(activeRound.id, numbersBeingBet, isSetBasedLottery, setPrice),
          supabase
            .from('bet_transfers')
            .select('bet_type, numbers, amount, status')
            .eq('round_id', activeRound.id)
        ]);

        const typeLimitsData = typeLimitsRes.data;
        (typeLimitsData || []).forEach((tl: any) => {
          typeLimitsMap[tl.bet_type] = Number(tl.max_per_number);
          typeCloseTimesMap[tl.bet_type] = tl.close_time;
          typeCloseTimeBehaviorsMap[tl.bet_type] = tl.close_time_behavior || 'close_immediately';
        });

        const hasReturnExcessBehaviors = (typeLimitsData || []).some(
          (tl: any) => tl.close_time && tl.close_time_behavior === 'return_excess'
        );
        const shouldLoadLimits = returnExcess || hasReturnExcessBehaviors;

        numberLimits = (numberLimitsRes.data || []).filter((nl: any) => nl.is_active === undefined || nl.is_active === true);
        currentTotals = targetedSubsResult.currentTotals;
        currentExactSetsMap = targetedSubsResult.currentExactSetsMap;
        current3SetTotalMap = targetedSubsResult.current3SetTotalMap;
        transfersList = (transfersRes.data || []).filter((t: any) => t.status !== 'returned');

        const finalInserts = [];
        const returnedBets: { numbers: string; betType: string; amount: number; typeLabel: string; reason?: 'closed' | 'overflow' | 'blocked'; entry_id?: string; displayNumbers?: string }[] = [];
        const insertPayoutPercentMap = new Map<any, number>();

        for (const insert of processedInserts) {
          const betType = insert.bet_type;
          const numbers = insert.numbers;
          const amount = insert.amount;

          // Check specific close time first
          const specificCloseTimeStr = typeCloseTimesMap[betType];
          // If member has temp access / extension, the round's general close time does not close them out.
          // Instead, their effective close time is memberEffectiveCloseTime (or none if unlimited temp access).
          const defaultCloseTime = hasTempAccess
            ? memberEffectiveCloseTime
            : new Date(activeRound.close_time);
          const typeCloseTime = specificCloseTimeStr && !hasTempAccess
            ? new Date(specificCloseTimeStr)
            : defaultCloseTime;
          const closeBehavior = typeCloseTimeBehaviorsMap[betType] || 'close_immediately';
          const isPastTypeCloseTime = typeCloseTime ? now >= typeCloseTime : false;

          if (isPastTypeCloseTime) {
            if (specificCloseTimeStr && !hasTempAccess && closeBehavior === 'return_excess') {
              // Past close time, but behavior is "return_excess" -> allowed to proceed.
              // Limits validation will be enforced.
            } else {
              // Closed! Refund this bet completely
              returnedBets.push({
                numbers,
                betType,
                amount,
                typeLabel: getThaiBetTypeLabel(betType, lotteryType),
                reason: 'closed',
                entry_id: insert.entry_id
              });
              continue;
            }
          }

          // Always check for blocked numbers (เลขปิด), regardless of returnExcess setting
          let isBlocked = false;
          if (isSetBasedLottery && (betType === '4_set' || betType === '4_top') && numbers?.length === 4) {
            const matching4SetBlock = findMatchingLimit(numberLimits, '4_set', numbers);
            if (matching4SetBlock && matching4SetBlock.limit_type === 'blocked') {
              isBlocked = true;
            }
          } else {
            const matchingBlock = findMatchingLimit(numberLimits, betType, numbers);
            if (matchingBlock && matchingBlock.limit_type === 'blocked') {
              isBlocked = true;
            }
          }

          if (isBlocked) {
            returnedBets.push({
              numbers,
              betType,
              amount,
              typeLabel: getThaiBetTypeLabel(betType, lotteryType),
              reason: 'blocked',
              entry_id: insert.entry_id,
              displayNumbers: insert.display_numbers
            });
            continue;
          }

          const shouldEnforceLimits = returnExcess || (isPastTypeCloseTime && closeBehavior === 'return_excess');

          if (shouldEnforceLimits) {
            if (isSetBasedLottery && (betType === '4_set' || betType === '4_top') && numbers?.length === 4) {
              const proposedSets = amount / setPrice;
              const last3 = numbers.slice(-3);

              const matching4SetLimit = findMatchingLimit(numberLimits, '4_set', numbers);
              const payoutPercent4Set = getEffectivePayoutPercent(matching4SetLimit, now);
              const isRateDef4Set = isRateLimitDefault(matching4SetLimit);
              const limit4Set = (matching4SetLimit !== null && !isRateDef4Set)
                ? (Number(matching4SetLimit.max_amount) / setPrice)
                : (typeLimitsMap['4_set'] !== undefined ? typeLimitsMap['4_set'] : (typeLimitsMap['4_top'] !== undefined ? typeLimitsMap['4_top'] : 999999999));
              const exactTransferred = transfersList
                .filter(t => (t.bet_type === '4_set' || t.bet_type === '4_top') && t.numbers === numbers)
                .reduce((sum, t) => sum + Math.floor((Number(t.amount) || 0) / setPrice), 0);
              const effectiveLimit4Set = limit4Set + exactTransferred;
              const currentExactSets = currentExactSetsMap.get(numbers) || 0;
              const remaining4Set = Math.max(0, effectiveLimit4Set - currentExactSets);

              const matching3SetLimit = findMatchingLimit(numberLimits, '3_set', last3);
              const isRateDef3Set = isRateLimitDefault(matching3SetLimit);
              const limit3Set = matching3SetLimit !== null
                ? (matching3SetLimit.limit_type === 'blocked' ? 0 : (isRateDef3Set ? (typeLimitsMap['3_set'] !== undefined ? typeLimitsMap['3_set'] : 999999999) : Number(matching3SetLimit.max_amount) / setPrice))
                : (typeLimitsMap['3_set'] !== undefined ? typeLimitsMap['3_set'] : 999999999);
              const totalTransferred3Set = transfersList
                .filter(t => (t.bet_type === '4_set' || t.bet_type === '3_set') && t.numbers?.slice(-3) === last3)
                .reduce((sum, t) => sum + Math.floor((Number(t.amount) || 0) / setPrice), 0);
              const effectiveLimit3Set = limit3Set + totalTransferred3Set;
              const current3SetTotal = current3SetTotalMap.get(last3) || 0;
              const remaining3Set = Math.max(0, effectiveLimit3Set - current3SetTotal);

              const acceptedSets = Math.min(proposedSets, remaining4Set, remaining3Set);
              const acceptedAmount = acceptedSets * setPrice;
              const excessAmount = (proposedSets - acceptedSets) * setPrice;

              if (acceptedSets > 0) {
                insert.amount = acceptedAmount;
                const commInfo = getCommissionInfo(userSettings?.lottery_settings, betType, lotteryType);
                insert.commission_amount = commInfo.isFixed ? commInfo.rate * acceptedSets : (acceptedAmount * commInfo.rate) / 100;
                insert.display_amount = `${acceptedAmount} บาท (${acceptedSets} ชุด)\u200C`;
                if (acceptedSets < proposedSets) {
                  insert.display_numbers = `${numbers}=${acceptedSets} 4ตัวชุด`;
                }
                finalInserts.push(insert);

                currentExactSetsMap.set(numbers, currentExactSets + acceptedSets);
                current3SetTotalMap.set(last3, current3SetTotal + acceptedSets);
                if (payoutPercent4Set < 100) {
                  insertPayoutPercentMap.set(insert, payoutPercent4Set);
                }
              }

              if (excessAmount > 0) {
                returnedBets.push({
                  numbers,
                  betType,
                  amount: excessAmount,
                  typeLabel: '4 ตัวชุด',
                  reason: 'overflow',
                  entry_id: insert.entry_id,
                  displayNumbers: insert.display_numbers
                });
              }
            } else {
              const matchingLimit = findMatchingLimit(numberLimits, betType, numbers);
              let limit = 999999999;
              let payoutPercent = 100;
              if (matchingLimit) {
                if (isRateLimitDefault(matchingLimit)) {
                  const typeLimit = typeLimitsMap[betType];
                  if (typeLimit !== undefined) {
                    limit = typeLimit;
                  }
                } else {
                  limit = Number(matchingLimit.max_amount);
                }
                payoutPercent = getEffectivePayoutPercent(matchingLimit, now);
              } else {
                const typeLimit = typeLimitsMap[betType];
                if (typeLimit !== undefined) {
                  limit = typeLimit;
                }
              }

              const alreadyTransferred = transfersList
                .filter(t => t.bet_type === betType && t.numbers === numbers)
                .reduce((sum, t) => sum + Number(t.amount || 0), 0);
              const effectiveLimit = limit + alreadyTransferred;
              const currentTotal = currentTotals.get(`${betType}|${numbers}`) || 0;
              const remaining = Math.max(0, effectiveLimit - currentTotal);

              const acceptedAmount = Math.min(amount, remaining);
              const excessAmount = amount - acceptedAmount;

              if (acceptedAmount > 0) {
                insert.amount = acceptedAmount;
                const commInfo = getCommissionInfo(userSettings?.lottery_settings, betType, lotteryType);
                insert.commission_amount = commInfo.isFixed ? commInfo.rate : (acceptedAmount * commInfo.rate) / 100;
                
                const bonusPct = betTypeBonus[betType] || 0;
                insert.display_amount = (betType !== '4_set' && bonusPct > 0)
                  ? acceptedAmount.toString() + '\u200B'
                  : acceptedAmount.toString() + '\u200C';

                if (excessAmount > 0) {
                  const baseAccepted = (betType !== '4_set' && bonusPct > 0)
                    ? Math.round(acceptedAmount / (1 + bonusPct / 100))
                    : acceptedAmount;
                  if (insert.display_numbers && /^(\d+)=[\d.]+(\s*.*)$/.test(insert.display_numbers)) {
                    insert.display_numbers = insert.display_numbers.replace(/^(\d+)=[\d.]+(\s*.*)$/, `$1=${baseAccepted}$2`);
                  }
                }
                
                finalInserts.push(insert);

                currentTotals.set(`${betType}|${numbers}`, currentTotal + acceptedAmount);
                if (payoutPercent < 100) {
                  insertPayoutPercentMap.set(insert, payoutPercent);
                }
              }

              if (excessAmount > 0) {
                const bonusPct = betTypeBonus[betType] || 0;
                const baseExcess = (betType !== '4_set' && bonusPct > 0)
                  ? Math.round(excessAmount / (1 + bonusPct / 100))
                  : excessAmount;
                returnedBets.push({
                  numbers,
                  betType,
                  amount: baseExcess,
                  typeLabel: getThaiBetTypeLabel(betType, lotteryType),
                  reason: 'overflow',
                  entry_id: insert.entry_id,
                  displayNumbers: insert.display_numbers
                });
              }
            }
          } else {
            // shouldEnforceLimits is false, accept all bets that didn't fail close time check
            // Still track & persist payout percent for reduced-rate limits
            const checkBetType = (isSetBasedLottery && (betType === '4_set' || betType === '4_top')) ? '4_set' : betType;
            const matchingLimit = findMatchingLimit(numberLimits, checkBetType, numbers);
            const effPayoutPct = getEffectivePayoutPercent(matchingLimit, now);
            if (effPayoutPct < 100) {
              insertPayoutPercentMap.set(insert, effPayoutPct);
            }
            finalInserts.push(insert);
          }
        }

          // Replace processedInserts with finalInserts
          processedInserts.length = 0;
          processedInserts.push(...finalInserts);
          totalBetAmount = processedInserts.reduce((sum, insert) => sum + insert.amount, 0);

          if (processedInserts.length === 0) {
            const setPrice = activeRound?.set_prices?.['4_set'] || activeRound?.set_prices?.['4_top'] || 120;
            // Group and summarize returned bets
            const groupedReturned = new Map<string, { numbers: string; betType: string; typeLabel: string; amount: number; reason?: string; displayNumbers?: string }>();
            returnedBets.forEach(rb => {
              const key = `${rb.numbers}|${rb.typeLabel}`;
              const existing = groupedReturned.get(key);
              if (existing) {
                existing.amount += rb.amount;
              } else {
                groupedReturned.set(key, { ...rb });
              }
            });

            const hasClosed = returnedBets.some(rb => rb.reason === 'closed');
            const hasOverflow = returnedBets.some(rb => rb.reason === 'overflow');
            const hasBlocked = returnedBets.some(rb => rb.reason === 'blocked');
            let summaryText = `❌ ส่งโพยไม่สำเร็จ! ❌\n`;
            if (hasClosed && !hasOverflow && !hasBlocked) {
              summaryText += `เลขทุกตัวในโพยที่ส่งมาปิดรับแทง\n\n`;
            } else if (!hasClosed && hasOverflow && !hasBlocked) {
              summaryText += `เลขทุกตัวในโพยที่ส่งมามีมูลค่าเกินลิมิต\n\n`;
            } else if (hasBlocked && !hasClosed && !hasOverflow) {
              summaryText += `เลขทุกตัวในโพยที่ส่งมาเป็นเลขปิด\n\n`;
            } else {
              summaryText += `เลขที่ส่งมาปิดรับแทงหรือมีมูลค่าเกินลิมิต\n\n`;
            }

            summaryText += `⚠️ เลขคืนสมาชิก ⚠️\n`;
            for (const rb of groupedReturned.values()) {
              const cleanTypeLabel = rb.typeLabel.replace(/\s+/g, '');
              const blockedSuffix = rb.reason === 'blocked' ? ' (คืน)' : '';
              if (isSetBasedLottery && (rb.betType === '4_set' || rb.betType === '4_top')) {
                const sets = Math.round(rb.amount / setPrice);
                summaryText += `${rb.numbers} (${cleanTypeLabel}) คืน: ${sets} ชุด=฿${rb.amount.toLocaleString('th-TH')}${blockedSuffix}\n`;
              } else {
                summaryText += `${rb.numbers} (${cleanTypeLabel}) คืน: ฿${rb.amount.toLocaleString('th-TH')}${blockedSuffix}\n`;
              }
            }
            await sendLineReply(replyToken, summaryText.trim());
            continue;
          }

        if (activeRound?.is_test_round) {
          // Enforce SuperAdmin-configured Test Round item/amount quota
          const quotaCheck = await checkTestRoundSubmissionQuotaDeno(activeRound, processedInserts.length, totalBetAmount);
          if (!quotaCheck.allowed) {
            await sendLineReply(replyToken, `❌ ส่งโพยไม่สำเร็จ: ${quotaCheck.reason}`);
            continue;
          }
        } else {
          // Verify Credit Limit of Dealer (using preloaded credit in 0ms)
          const creditCheck = await checkDealerCreditForBet(dealerId, totalBetAmount, preloadedSubscription, preloadedCredit);
          if (!creditCheck.allowed) {
            await sendLineReply(replyToken, `❌ ส่งโพยไม่สำเร็จ: เครดิตห้องของเจ้ามือไม่เพียงพอกรุณาแจ้งเจ้ามือเพื่อเพิ่มเครดิตค่ะ\n(${creditCheck.message})`);
            continue;
          }
        }

        // Write Submissions to Database (always track actual LINE UID who keyed the bet & actual_payout_percent)
        const rowsToInsert = processedInserts.map((row) => ({
          ...row,
          actual_payout_percent: insertPayoutPercentMap.get(row) ?? row.actual_payout_percent ?? 100,
          submitted_by_line_user_id: userId
        }));
        const { error: insertErr } = await supabase
          .from('submissions')
          .insert(rowsToInsert);

        if (insertErr) {
          console.error("Submissions insert failed:", insertErr);
          await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาดในการบันทึกข้อมูลโพย กรุณาส่งใหม่อีกครั้ง`);
          continue;
        }

        // Trigger Credit pending calculation update in background (skip for test rounds)
        if (!activeRound?.is_test_round) {
          updatePendingDeduction(dealerId).catch(err => {
            console.error("Failed updating credit pending:", err);
          });
        }

        // Format and send confirmation ticket
        const isGroupAssistantSubmit = Boolean((singlePrimaryAssistantMeta || groupAssistant) && !isDealer && !isAdmin && !isManager);
        const ticketProfile = isGroupAssistantSubmit ? profile : (senderProfile || profile);
        const baseSenderName = ticketProfile?.full_name || 'ผู้ใช้ LINE';
        const senderName = singlePrimaryAssistantMeta
          ? (singlePrimaryAssistantMeta.hasOwnPrimaryProfile
              ? `${baseSenderName} (${singlePrimaryAssistantMeta.assistantDisplayName})`
              : `${baseSenderName} (ผู้ช่วย: ${singlePrimaryAssistantMeta.assistantDisplayName})`)
          : (isGroupAssistantSubmit
              ? `${baseSenderName} (ผู้ช่วย: ${groupAssistant.assistant_name || 'ผู้ช่วยคีย์'})`
              : baseSenderName);
        const senderIdVal = ticketProfile?.member_code || (ticketProfile?.id ? ticketProfile.id.substring(0, 5) : '-');

        let summaryText = activeRound?.is_test_round
          ? `✅บันทึกโพยสำเร็จ! (🧪 งวดทดลอง)✅\n`
          : `✅บันทึกโพยสำเร็จ!✅\n`;
        summaryText += `ผู้ส่งโพย: ${senderName}\n`;
        summaryText += `ID: ${senderIdVal}\n`;
        summaryText += `------------------------\n`;

        const formattedDetailLines: string[] = [];
        if (senderPoyDisplay === 'full') {
          const entryGroups = new Map<string, any[]>();
          processedInserts.forEach((insert) => {
            const gid = insert.entry_id;
            if (gid) {
              if (!entryGroups.has(gid)) {
                entryGroups.set(gid, []);
              }
              entryGroups.get(gid)!.push(insert);
            }
          });

          entryGroups.forEach((group) => {
            const first = group[0];
            const count = group.length;
            const disp = first.display_numbers || '';
            const alreadyHasCountSuffix = /\(\d+\)\s*$/.test(disp);
            const countSuffix = (count > 1 && !alreadyHasCountSuffix) ? ` (${count})` : '';
            // Check for payout percent annotation (เลขอั้นเฉพาะจ่าย%)
            let payoutSuffix = '';
            const insertWithPayout = group.find(i => insertPayoutPercentMap.has(i));
            if (insertWithPayout) {
              const pct = insertPayoutPercentMap.get(insertWithPayout)!;
              payoutSuffix = ` (${pct}%)`;
            }
            formattedDetailLines.push(`${disp}${countSuffix}${payoutSuffix}`);
          });
        }

        const totalBaseAmount = processedInserts.reduce((sum, insert) => {
          const bt = insert.bet_type;
          const bonusPct = betTypeBonus[bt] || 0;
          const base = (bt !== '4_set' && bonusPct > 0)
            ? Math.round(insert.amount / (1 + bonusPct / 100))
            : insert.amount;
          return sum + base;
        }, 0);
        const totalBonusAmount = totalBetAmount - totalBaseAmount;

        let returnedText: string | null = null;

        if (returnedBets && returnedBets.length > 0) {
          const setPrice = activeRound?.set_prices?.['4_set'] || activeRound?.set_prices?.['4_top'] || 120;
          const totalReturnedAmount = returnedBets.reduce((sum, rb) => sum + rb.amount, 0);
          const originalTotalAmount = totalBaseAmount + totalReturnedAmount;

          const successfulParsedCount = new Set(processedInserts.map(i => i.entry_id)).size;
          const returnedParsedCount = new Set(returnedBets.map(rb => rb.entry_id)).size;

          summaryText += `ส่งเลข: ${parsedBets.length} รายการ\n`;
          summaryText += `ยอดรวม: ฿${originalTotalAmount.toLocaleString('th-TH')}\n`;
          summaryText += `==============\n`;
          summaryText += `ส่งเลขสำเร็จ: ${successfulParsedCount} รายการ\n`;
          summaryText += `ยอดส่งสำเร็จ: ฿${totalBetAmount.toLocaleString('th-TH')}\n`;
          if (senderPoyDisplay === 'full' && formattedDetailLines.length > 0) {
            summaryText += `-------------------\n`;
            summaryText += formattedDetailLines.join('\n') + '\n';
          }
          summaryText = summaryText.trimEnd();

          // Separate returned numbers into a dedicated bubble placed right above the cancel message
          // so members never miss returned numbers on long bills.
          let retMsg = `⚠️ เลขคืนสมาชิก ⚠️\n`;
          retMsg += `ผู้ส่งโพย: ${senderName} (ID: ${senderIdVal})\n`;
          retMsg += `-------------------\n`;
          retMsg += `คืนเลข: ${returnedParsedCount} รายการ\n`;
          retMsg += `ยอดคืน: ฿${totalReturnedAmount.toLocaleString('th-TH')}\n`;
          retMsg += `-------------------\n`;

          // Group and summarize returned bets
          const groupedReturned = new Map<string, { numbers: string; betType: string; typeLabel: string; amount: number; reason?: string; displayNumbers?: string }>();
          returnedBets.forEach(rb => {
            const key = `${rb.numbers}|${rb.typeLabel}`;
            const existing = groupedReturned.get(key);
            if (existing) {
              existing.amount += rb.amount;
            } else {
              groupedReturned.set(key, { ...rb });
            }
          });

          for (const rb of groupedReturned.values()) {
            const cleanTypeLabel = rb.typeLabel.replace(/\s+/g, '');
            const blockedSuffix = rb.reason === 'blocked' ? ' (คืน)' : '';
            if (isSetBasedLottery && (rb.betType === '4_set' || rb.betType === '4_top')) {
              const sets = Math.round(rb.amount / setPrice);
              retMsg += `${rb.numbers} (${cleanTypeLabel}) คืน: ${sets} ชุด=฿${rb.amount.toLocaleString('th-TH')}${blockedSuffix}\n`;
            } else {
              retMsg += `${rb.numbers} (${cleanTypeLabel}) คืน: ฿${rb.amount.toLocaleString('th-TH')}${blockedSuffix}\n`;
            }
          }
          returnedText = retMsg.trimEnd();
        } else {
          summaryText += `จำนวน: ${parsedBets.length} รายการ\n`;
          if (totalBonusAmount > 0) {
            summaryText += `ยอดแทง: ฿${totalBaseAmount.toLocaleString('th-TH')}\n`;
            summaryText += `ยอดแถม: ฿${totalBonusAmount.toLocaleString('th-TH')}\n`;
          } else {
            summaryText += `ยอดรวม: ฿${totalBetAmount.toLocaleString('th-TH')}\n`;
          }
          summaryText += `------------------------\n`;
          if (senderPoyDisplay === 'full' && formattedDetailLines.length > 0) {
            summaryText += formattedDetailLines.join('\n') + '\n';
            summaryText += `------------------------\n`;
          }
          summaryText = summaryText.trimEnd();
        }

        // Guard against LINE's 5,000-character limit per text bubble on very long bills
        if (summaryText.length > 4800) {
          summaryText = summaryText.slice(0, 4750).trimEnd() + '\n... (มีรายการเพิ่มเติม)';
        }
        if (returnedText && returnedText.length > 4800) {
          returnedText = returnedText.slice(0, 4750).trimEnd() + '\n... (มีเลขคืนเพิ่มเติม)';
        }

        if (senderPoyDisplay !== 'none' || (returnedBets && returnedBets.length > 0)) {
          const cancelMsg = `/ยกเลิก ${billId}`;
          const replyMessages = returnedText
            ? [summaryText, returnedText, cancelMsg]
            : [summaryText, cancelMsg];
          await sendLineReply(replyToken, replyMessages);
        }
      }
      } catch (error: any) {
        console.error('Error handling loop event:', error);
        if (replyToken) {
          try {
            await sendLineReply(replyToken, `❌ เกิดข้อผิดพลาดของบอท: ${error.message || error}\n${error.stack || ''}`);
          } catch (sendErr) {
            console.error('Failed to send error reply:', sendErr);
          }
        }
      }
    }
    if (isProcessingQueue || currentQueueId) {
      await supabase
        .from('line_webhook_queue')
        .update({ 
          status: 'completed',
          error_message: debugInfo || null
        })
        .eq('id', currentQueueId)
    }

    return new Response(JSON.stringify({ success: true }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 200
    })

  } catch (error: any) {
    console.error('Error handling webhook event:', error);

    if (isProcessingQueue || currentQueueId) {
      try {
        await supabase
          .from('line_webhook_queue')
          .update({ status: 'failed', error_message: error.message || String(error) })
          .eq('id', currentQueueId)
      } catch (dbErr) {
        console.error('Failed to update queue status on error:', dbErr);
      }
    }

    return new Response(JSON.stringify({ success: false, message: error.message }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 500
    })
  }
})
