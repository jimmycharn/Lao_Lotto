import { describe, it, expect } from 'vitest'
import { parseMultiLinePaste } from './pasteParser.ts'

describe('line-bot pasteParser - parenthetical multipliers with operator', () => {
  it('should parse 694 = 500*(200×5) and variations correctly as กลับ', () => {
    const cases = [
      '694 = 500*(200×5)',
      '694 = 500*(200*5)',
      '694 = 500 * (200 × 5)',
      '694 = 500*(5×200)',
      '694 = 500(200×5)',
      '694 = 500*200*5',
      '694 = 500*5*200'
    ]
    for (const text of cases) {
      const result = parseMultiLinePaste(text, 'lao')
      expect(result.length).toBe(1)
      expect(result[0]).toMatchObject({
        numbers: '694',
        amount: 500,
        amount2: 200,
        betType: '3_top',
        specialType: 'reverse',
        typeLabel: 'กลับ'
      })
    }
  })

  it('should parse inline float bets with equals/colon/spaces correctly (e.g. 9 ลอยล่าง=500)', () => {
    const cases = [
      { text: '9 ลอยล่าง=500', numbers: '9', amount: 500, betType: 'run_bottom', typeLabel: 'ลอยล่าง' },
      { text: '9 ลอยล่าง = 500', numbers: '9', amount: 500, betType: 'run_bottom', typeLabel: 'ลอยล่าง' },
      { text: '9 ลอยล่าง 500', numbers: '9', amount: 500, betType: 'run_bottom', typeLabel: 'ลอยล่าง' },
      { text: '9 ลอยล่าง:500', numbers: '9', amount: 500, betType: 'run_bottom', typeLabel: 'ลอยล่าง' },
      { text: '9 ลอยล่าง-500', numbers: '9', amount: 500, betType: 'run_bottom', typeLabel: 'ลอยล่าง' },
      { text: '9ลอยล่าง=500', numbers: '9', amount: 500, betType: 'run_bottom', typeLabel: 'ลอยล่าง' },
      { text: '9 วิ่งล่าง=500', numbers: '9', amount: 500, betType: 'run_bottom', typeLabel: 'ลอยล่าง' },
      { text: '9 ลอยบน=500', numbers: '9', amount: 500, betType: 'run_top', typeLabel: 'ลอยบน' },
      { text: '9 วิ่งบน=500', numbers: '9', amount: 500, betType: 'run_top', typeLabel: 'ลอยบน' },
      { text: '123 โต๊ด=50', numbers: '123', amount: 50, betType: '3_tod', typeLabel: 'โต๊ด' },
      { text: '123โต๊ด=50', numbers: '123', amount: 50, betType: '3_tod', typeLabel: 'โต๊ด' },
    ]

    for (const c of cases) {
      const res = parseMultiLinePaste(c.text, 'thai')
      expect(res).toHaveLength(1)
      expect(res[0]).toMatchObject({
        numbers: c.numbers,
        amount: c.amount,
        betType: c.betType,
        typeLabel: c.typeLabel
      })
    }
  })

  it('should parse 2-digit float/tod with T or t prefix as 2_run (ลอย) (e.g. T49 = 200, T 49=200, t49 200)', () => {
      const cases = [
        'T49 = 200',
        'T 49=200',
        't49 = 200',
        't 49=200',
        'T49 200',
        't49 200',
        'T 49 200',
        't 49 200',
        'T-49 = 200',
        'T.49 = 200',
        'T49*200',
        'T49-200'
      ]

      for (const text of cases) {
        const res = parseMultiLinePaste(text, 'lao')
        expect(res).toHaveLength(1)
        expect(res[0]).toMatchObject({
          numbers: '49',
          amount: 200,
          betType: '2_run',
          typeLabel: 'ลอย',
          formattedLine: '49=200 ลอย'
        })
      }
    })

    it('should parse the exact user screenshot message with T prefix and suffix correctly', () => {
      const text = `974 = 55 x 6\nT 49 = 300\nT 47 = 200 โต๊ด`
      const res = parseMultiLinePaste(text, 'lao')
      expect(res).toHaveLength(3)

      expect(res[0]).toMatchObject({
        numbers: '974',
        amount: 55,
        amount2: 6,
        betType: '3_top',
        specialType: 'set6',
        typeLabel: 'คูณชุด',
        formattedLine: '974=55*6 คูณชุด'
      })

      expect(res[1]).toMatchObject({
        numbers: '49',
        amount: 300,
        amount2: null,
        betType: '2_run',
        typeLabel: 'ลอย',
        formattedLine: '49=300 ลอย'
      })

      expect(res[2]).toMatchObject({
        numbers: '47',
        amount: 200,
        amount2: null,
        betType: '2_run',
        typeLabel: 'ลอย',
        formattedLine: '47=200 ลอย'
      })
    })

    it('should parse T context header and multi-number lines with T prefix', () => {
      const contextRes = parseMultiLinePaste('T\n49=200\n58=100', 'lao')
      expect(contextRes).toHaveLength(2)
      expect(contextRes[0]).toMatchObject({
        numbers: '49',
        amount: 200,
        betType: '2_run',
        typeLabel: 'ลอย'
      })
      expect(contextRes[1]).toMatchObject({
        numbers: '58',
        amount: 100,
        betType: '2_run',
        typeLabel: 'ลอย'
      })

      const multiRes = parseMultiLinePaste('T 49, 58 = 200', 'lao')
      expect(multiRes).toHaveLength(2)
      expect(multiRes[0]).toMatchObject({
        numbers: '49',
        amount: 200,
        betType: '2_run',
        typeLabel: 'ลอย'
      })
      expect(multiRes[1]).toMatchObject({
        numbers: '58',
        amount: 200,
        betType: '2_run',
        typeLabel: 'ลอย'
      })
    })

    it('should parse 2-digit bets with *ชุด and *ช as reverse (กลับ) or doubled straight for double digits', () => {
      const topBlock = parseMultiLinePaste('98\n65\n68  30*ชุด', 'lao')
      expect(topBlock.map(b => b.formattedLine)).toEqual([
        '98=30*30 บนกลับ',
        '65=30*30 บนกลับ',
        '68=30*30 บนกลับ',
      ])

      const shortBlock = parseMultiLinePaste('98\n65\n68  30*ช', 'lao')
      expect(shortBlock.map(b => b.formattedLine)).toEqual([
        '98=30*30 บนกลับ',
        '65=30*30 บนกลับ',
        '68=30*30 บนกลับ',
      ])

      const bothBlock = parseMultiLinePaste('บล\n65\n68  30*ชุด', 'lao')
      expect(bothBlock.map(b => b.formattedLine)).toEqual([
        '65=30*30 บนกลับ',
        '65=30*30 ล่างกลับ',
        '68=30*30 บนกลับ',
        '68=30*30 ล่างกลับ',
      ])

      const doubleSingle = parseMultiLinePaste('66 30*ชุด', 'lao')
      expect(doubleSingle).toHaveLength(1)
      expect(doubleSingle[0]).toMatchObject({
        numbers: '66',
        amount: 60,
        amount2: null,
        betType: '2_top',
        typeLabel: 'บน',
        formattedLine: '66=60 บน',
      })

      const commaBottom = parseMultiLinePaste('66, 68 30*ช ล่าง', 'lao')
      expect(commaBottom.map(b => b.formattedLine)).toEqual([
        '66=60 ล่าง',
        '68=30*30 ล่างกลับ',
      ])
    })

    it('parses multiline 3-digit bare numbers followed by 3-part reverse amount (150*5*30, 150*30*5, =150*5*30, 281=150*5*30, 281 150*5*30)', () => {
      const variants = [
        '498\n350 \n281 \n150*5*30',
        '498\n350 \n281 \n150*30*5',
        '498\n350 \n281 \n=150*5*30',
        '498\n350 \n281 \n=150*30*5',
        '498\n350 \n281=150*5*30',
        '498\n350 \n281 150*5*30',
      ]

      for (const text of variants) {
        const res = parseMultiLinePaste(text, 'thai')
        expect(res).toHaveLength(3)
        expect(res.map(b => ({
          numbers: b.numbers,
          amount: b.amount,
          amount2: b.amount2,
          betType: b.betType,
          specialType: b.specialType,
          formattedLine: b.formattedLine,
        }))).toEqual([
          { numbers: '498', amount: 150, amount2: 30, betType: '3_top', specialType: 'reverse', formattedLine: '498=150*30 กลับ' },
          { numbers: '350', amount: 150, amount2: 30, betType: '3_top', specialType: 'reverse', formattedLine: '350=150*30 กลับ' },
          { numbers: '281', amount: 150, amount2: 30, betType: '3_top', specialType: 'reverse', formattedLine: '281=150*30 กลับ' },
        ])
      }
    })

    it('parses full 3-perm reverse format with non-multiple-of-5 amounts (e.g. 122=44*33*33, 122=33*33*33, 122=44*33*20)', () => {
      const res1 = parseMultiLinePaste('122=44*33*33', 'lao')
      expect(res1).toHaveLength(1)
      expect(res1[0]).toMatchObject({
        numbers: '122',
        amount: 44,
        amount2: 33,
        betType: '3_top',
        specialType: 'reverse',
        typeLabel: 'กลับ',
        formattedLine: '122=44*33 กลับ',
      })

      const res2 = parseMultiLinePaste('122=33*33*33', 'lao')
      expect(res2).toHaveLength(1)
      expect(res2[0]).toMatchObject({
        numbers: '122',
        amount: 33,
        amount2: 3,
        betType: '3_top',
        specialType: 'set3',
        typeLabel: 'คูณชุด',
      })

      const res3 = parseMultiLinePaste('122=44*33*20', 'lao')
      expect(res3).toHaveLength(3)
      expect(res3.map(b => ({ numbers: b.numbers, amount: b.amount, betType: b.betType }))).toEqual([
        { numbers: '122', amount: 44, betType: '3_top' },
        { numbers: '212', amount: 33, betType: '3_top' },
        { numbers: '221', amount: 20, betType: '3_top' },
      ])
    })
})
