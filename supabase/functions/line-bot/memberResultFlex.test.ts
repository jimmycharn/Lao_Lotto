import { describe, it, expect } from 'vitest'
import { buildMemberResultFlexBubble } from './memberResultFlex'

describe('memberResultFlex - buildMemberResultFlexBubble', () => {
  it('sets flex: 0 on labels and flex: 1 with wrap: true on all metric values so large amounts do not truncate', () => {
    const bubble = buildMemberResultFlexBubble({
      roundDisplayDate: '01-12-2569',
      lotteryTypeLabel: 'หวยไทย',
      winNumStr: '272375 / 83',
      userName: 'พี่น้ำค้าง',
      roundedBet: 36421,
      roundedComm: 8391,
      roundedRemaining: 28030,
      roundedWin: 36775,
      winCount: 10,
      netLabel: 'ต้องเก็บ ฿8,745',
      netColor: '#10b981'
    })

    const cardContents = bubble.body.contents[0].contents
    const horizontalRows = cardContents.filter((c: any) => c.type === 'box' && c.layout === 'horizontal')
    expect(horizontalRows).toHaveLength(5)

    for (const row of horizontalRows) {
      const [labelNode, valueNode] = row.contents
      expect(labelNode.flex).toBe(0)
      expect(valueNode.flex).toBe(1)
      expect(valueNode.wrap).toBe(true)
      expect(valueNode.align).toBe('end')
    }

    const winRow = horizontalRows[3]
    expect(winRow.contents[0].text).toBe('ยอดถูกรางวัล:')
    expect(winRow.contents[1].text).toBe('ถูก 10 ครั้ง / ฿36,775')
  })
})
