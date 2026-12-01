export interface MemberResultFlexBubbleParams {
  roundDisplayDate: string;
  lotteryTypeLabel: string;
  winNumStr: string;
  userName: string;
  roundedBet: number;
  roundedComm: number;
  roundedRemaining: number;
  roundedWin: number;
  winCount: number;
  netLabel: string;
  netColor: string;
}

function buildMetricRow(
  label: string,
  value: string,
  valueColor: string,
  margin: 'md' | 'sm' = 'sm',
  boldLabel = false
) {
  return {
    type: 'box',
    layout: 'horizontal',
    margin,
    contents: [
      {
        type: 'text',
        text: label,
        size: 'sm',
        color: boldLabel ? '#0f172a' : '#64748b',
        ...(boldLabel ? { weight: 'bold' } : {}),
        flex: 0
      },
      {
        type: 'text',
        text: value,
        weight: 'bold',
        size: 'sm',
        color: valueColor,
        align: 'end',
        flex: 1,
        margin: 'sm',
        wrap: true
      }
    ]
  };
}

/**
 * Builds the LINE Flex carousel bubble for `/แจ้งผล` and result announcements.
 * Uses `flex: 0` on fixed Thai labels and `flex: 1` + `wrap: true` on numeric values
 * so large win amounts (e.g. `ถูก 10 ครั้ง / ฿36,775`) are never truncated with ellipsis.
 */
export function buildMemberResultFlexBubble(params: MemberResultFlexBubbleParams) {
  const {
    roundDisplayDate,
    lotteryTypeLabel,
    winNumStr,
    userName,
    roundedBet,
    roundedComm,
    roundedRemaining,
    roundedWin,
    winCount,
    netLabel,
    netColor
  } = params;

  return {
    type: 'bubble',
    size: 'mega',
    header: {
      type: 'box',
      layout: 'vertical',
      backgroundColor: '#4f46e5',
      paddingAll: 'lg',
      contents: [
        {
          type: 'text',
          text: '📊 ผลได้เสียการแทงของคุณ',
          weight: 'bold',
          size: 'md',
          color: '#ffffff'
        },
        {
          type: 'text',
          text: `งวดวันที่: ${roundDisplayDate} (${lotteryTypeLabel})`,
          size: 'xs',
          color: '#c7d2fe',
          margin: 'xs',
          wrap: true
        },
        {
          type: 'text',
          text: `🏆 ผลรางวัล: ${winNumStr}`,
          size: 'sm',
          color: '#fbbf24',
          margin: 'xs',
          weight: 'bold',
          wrap: true
        },
        {
          type: 'text',
          text: '🎉 ประกาศผลรางวัลแล้ว',
          size: 'xs',
          color: '#10b981',
          margin: 'xs',
          weight: 'bold'
        }
      ]
    },
    body: {
      type: 'box',
      layout: 'vertical',
      backgroundColor: '#f8fafc',
      paddingAll: 'md',
      contents: [
        {
          type: 'box',
          layout: 'vertical',
          backgroundColor: '#ffffff',
          cornerRadius: 'md',
          paddingAll: 'lg',
          contents: [
            {
              type: 'text',
              text: `คุณ ${userName}`,
              weight: 'bold',
              size: 'md',
              color: '#0f172a',
              wrap: true
            },
            {
              type: 'separator',
              margin: 'md',
              color: '#e2e8f0'
            },
            buildMetricRow('ยอดส่งแทง:', `฿${roundedBet.toLocaleString('th-TH')}`, '#0f172a', 'md'),
            buildMetricRow('ส่วนลด/ค่าคอม:', `฿${roundedComm.toLocaleString('th-TH')}`, '#0f172a', 'sm'),
            buildMetricRow('ยอดเหลือสุทธิ:', `฿${roundedRemaining.toLocaleString('th-TH')}`, '#10b981', 'sm'),
            buildMetricRow('ยอดถูกรางวัล:', `ถูก ${winCount} ครั้ง / ฿${roundedWin.toLocaleString('th-TH')}`, '#0f172a', 'sm'),
            {
              type: 'separator',
              margin: 'md',
              color: '#e2e8f0'
            },
            buildMetricRow('สรุปยอดสุทธิ:', netLabel, netColor, 'md', true)
          ]
        }
      ]
    }
  };
}
