# แผนพัฒนา: ระบบคีย์โพยและสั่งงานผ่าน Telegram Bot (อนาคต)

> [!NOTE]
> เอกสารนี้บันทึกแนวทางและโครงสร้างสำหรับเพิ่มช่องทาง **Telegram** ควบคู่กับ LINE Bot โดยใช้ฐานข้อมูลและสมองคำนวณชุดเดียวกัน (ยังไม่ได้เริ่มลงมือพัฒนาจริง)

---

## 1. เป้าหมายและภาพรวมสถาปัตยกรรม

- เปิดให้สมาชิก, ผู้ช่วยคีย์, และเจ้ามือ/แอดมิน สามารถผูกกลุ่ม Telegram และส่งโพย/ดูสรุป/ยกเลิกบิล/ตรวจสลิป ผ่าน Telegram ได้เหมือน LINE
- ใช้ **Core Logic และฐานข้อมูลชุดเดียวกัน** กับ LINE Bot เพื่อให้แก้กติกาหวย/สูตร/สิทธิ์ครั้งเดียว มีผลทั้งสองแพลตฟอร์ม
- รองรับทั้ง **กลุ่มบัญชีหลักเดียว (`single_primary`)** และ **กลุ่มรวม (`multi_member`)** รวมถึง **1 ผู้ช่วยคีย์ ช่วยได้หลายกลุ่ม**

```mermaid
flowchart LR
    LINE["LINE Webhook"] --> LB["line-bot Edge Function"]
    TG["Telegram Webhook"] --> TB["telegram-bot Edge Function"]
    LB --> CORE["Shared Core Logic (Parser / Pricing / Primary / Summary)"]
    TB --> CORE
    CORE --> DB[("Supabase PostgreSQL")]
    LB --> LUI["Flex Message / Quick Reply"]
    TB --> TUI["Telegram HTML / Inline Keyboard"]
```

---

## 2. โมดูลเดิมที่นำกลับมาใช้ได้ทันที (Reuse ~70–80%)

โมดูลเหล่านี้ใน `supabase/functions/line-bot/` สามารถย้ายเข้าโฟลเดอร์กลาง (เช่น `supabase/functions/_shared/`) เพื่อให้ทั้ง `line-bot` และ `telegram-bot` import ร่วมกันได้เลย:

| หน้าที่ | ไฟล์เดิม |
|---|---|
| แกะเลขแทง, กลับ, คูณชุด, โน๊ตบิล | `pasteParser.ts` |
| คำนวณตีออก, แปลงโต๊ด, สรุปตีออก | `layoffCalculator.ts`, `layoffTodConverter.ts`, `layoffSummaryHelper.ts` |
| ตรวจผลรางวัล, รหัสสมาชิก, ขอบเขตกลุ่ม | `winningNumbers.ts`, `memberCode.ts`, `groupScopeHelper.ts`, `payoutLimitHelper.ts` |
| โหมดกลุ่ม `single_primary` / ผู้ช่วยคีย์ / ยกเลิกบิล / `/ยอด` | `groupPrimaryHelper.ts`, `assistantHelper.ts`, `onboardingHelper.ts` |
| กติการอบปิดรับ, ข้อความคุยเล่น (`..`), ตรวจสลิป | `inactiveNoticeHelper.ts`, `conversationHelper.ts`, `slipSettlementHelper.ts`, `slipOkClient.ts` |

---

## 3. สิ่งที่ต้องออกแบบและพัฒนาเพิ่ม

### 3.1 ฐานข้อมูล (Migration ใหม่ — ยึดกฎห้ามลบข้อมูลเก่า)
- **ตาราง `profiles`**:
  - เพิ่ม `telegram_user_id TEXT UNIQUE` (ควบคู่กับ `line_user_id` เพื่อให้ 1 บัญชีเว็บผูกได้ทั้ง LINE และ Telegram)
- **กลุ่มและสมาชิก Telegram**:
  - สร้างตารางเฉพาะหรือขยายรองรับแพลตฟอร์ม (`telegram_groups`, `telegram_group_members`, `telegram_group_assistants`, `telegram_group_onboarding_states`) หรือใช้โครงสร้างเทียบเท่า `line_groups` / `line_group_assistants`:
    - `chat_id TEXT UNIQUE NOT NULL` (รองรับการอัปเดตเมื่อ Telegram migrate จาก group → supergroup)
    - `group_binding_mode` (`'single_primary'` เป็นค่าเริ่มต้น / `'multi_member'`)
    - `primary_profile_id UUID REFERENCES profiles(id)`
    - `allow_staff_bet`, `staff_member_id`, `is_admin_group`, `disable_auto_register`, `disable_replies`, `lottery_type`, `settlement_mode`, `member_permissions`
    - `telegram_group_assistants` ผูกด้วย `(telegram_chat_id, telegram_user_id)` พร้อม `can_view_summary` (default `false`) และ `is_active` (default `true`)
- **ตาราง `submissions`**:
  - เพิ่มคอลัมน์หรือใช้ตัวระบุผู้คีย์เพิ่มเติม (เช่น `submitted_by_telegram_user_id TEXT` หรือคอลัมน์กลางที่รองรับผู้ช่วยฝั่ง Telegram สำหรับกรอง `/สรุป` `/ยอด` `/โพย` `/โพย ถูก` เฉพาะผู้ช่วย และสิทธิ์ `/ยกเลิก` บิลตัวเอง)

### 3.2 Edge Function ใหม่: `supabase/functions/telegram-bot/`
- **Webhook & Security**:
  - ตรวจสอบ Header `X-Telegram-Bot-Api-Secret-Token`
  - Deploy ด้วย `--no-verify-jwt`
- **จัดการข้อกำหนดเฉพาะของ Telegram**:
  1. **Bot Privacy Mode**: ตั้งค่าใน `@BotFather` ด้วย `/setprivacy -> Disable` (หรือให้บอทเป็น Admin ในกลุ่ม) เพื่อให้บอทเห็นข้อความเลขแทงทั่วไปที่ไม่ขึ้นต้นด้วย `/`
  2. **Supergroup Migration**: ดัก event `message.migrate_to_chat_id` เพื่ออัปเดต `chat_id` ใหม่เข้าฐานข้อมูลอัตโนมัติไม่ให้กลุ่มหลุด
  3. **การตอบกลับ & การส่งจำนวนมาก**: ใช้ Telegram Bot API `sendMessage` / `answerCallbackQuery` แทน `replyToken` (สามารถส่งข้อความยาวและ Broadcast `/ประกาศ` `/เริ่มขาย` เข้าทุกกลุ่มได้ฟรี ไม่ติดโควตา 429)
  4. **คำสั่งภาษาไทยและอังกฤษ**: Telegram ไฮไลต์คำสั่ง `/` ภาษาอังกฤษอัตโนมัติ จึงควรรองรับทั้งคำสั่งภาษาไทย (`/สรุป`, `/ยอด`, `/โพย`, `/ยกเลิก`, `/bind`) และภาษาอังกฤษ (`/summary`, `/total`, `/bill`, `/cancel`, `/id`, `/help`) พร้อม Inline Keyboard Buttons ให้กดง่ายบนมือถือ

### 3.3 แปลงหน้าตารายงาน (Flex Message → Telegram HTML + Inline Keyboard)
- Telegram ไม่มี Flex Message JSON จึงต้องเขียน Formatter แปลงข้อความ:
  - ยืนยันรับโพย + ใบโพยย่อ/เต็ม
  - `/สรุป`, `/ยอด`, `/ยอดรวม`, `/โพย`, `/โพย ถูก` (ใช้ `<b>`, `<code>`, `<pre>` และรักษาเงื่อนไข **ซ่อนค่าคอม** + กรองเฉพาะบิลที่ผู้ช่วยคนนั้นคีย์เอง)
  - ปุ่มกดยืนยัน/ตั้งค่าด้วย `InlineKeyboardMarkup` (เช่น กดยืนยัน `Y` / `ยกเลิก` / `ตั้งบัญชีหลัก`)

### 3.4 หน้าเว็บ (Frontend)
- **แท็บตั้งค่าเจ้ามือ**: เพิ่มการจัดการ Telegram Bot (สร้างรหัส `/bind`, ตั้งค่ารูปแบบกลุ่ม `บัญชีหลักเดียว` / `กลุ่มรวม`, เลือกบัญชีหลักจากสมาชิกในกลุ่ม Telegram, เปิด-ปิดสิทธิ์ผู้ช่วยคีย์) ในแนวทางเดียวกับ `DealerLineBotTab.jsx`
- **หน้าโปรไฟล์ (`Profile.jsx`)**: เพิ่มช่องกรอก/เชื่อมต่อ `telegram_user_id`

---

## 4. แผนแบ่งเฟสการพัฒนา (Roadmap)

### เฟส 1: แยก Shared Core + Telegram MVP
- ย้าย helper กลางไปยัง `supabase/functions/_shared/` (ไม่ให้กระทบ `line-bot` เดิม + รัน unit test ครบ)
- สร้าง Migration เพิ่ม `profiles.telegram_user_id` และตารางกลุ่ม/ผู้ช่วย Telegram
- สร้าง `supabase/functions/telegram-bot/` รองรับ:
  - `/bind` ผูกกลุ่ม + อัปเดต `migrate_to_chat_id`
  - รับสมาชิกใหม่ตามโหมด `single_primary` / `multi_member`
  - รับโพย, ตรวจเครดิต, ตรวจเลขอั้น/รอบปิดรับ, บันทึก `submissions`, ตอบกลับรับโพย, และ `/ยกเลิก` (`/cancel`)

### เฟส 2: รายงานผู้ช่วย/สมาชิก, สลิป และหน้าตั้งค่าเว็บ
- เพิ่ม `/สรุป`, `/ยอด`, `/ยอดรวม`, `/โพย`, `/โพย ถูก`, `/id`, `/คำสั่ง` บน Telegram (พร้อม Inline Keyboard และซ่อนค่าคอมสำหรับผู้ช่วยคีย์)
- เชื่อมต่อส่งรูปสลิปใน Telegram ผ่าน `getFile` → `slipOkClient`
- เพิ่ม UI จัดการ Telegram Bot บนหน้าตั้งค่าเจ้ามือ และช่องผูก Telegram ID ในหน้าโปรไฟล์ (ใช้ `fetchAllRows` + `.order(...)` กับทุกตารางสะสม)

### เฟส 3: คำสั่งฝั่งเจ้ามือ / แอดมิน / ตีออกครบชุด
- รองรับคำสั่งกลุ่มแอดมินบน Telegram (`/เปิด`, `/ปิด`, `/เริ่มขาย`, `/สร้าง`, `/ประกาศ`, `/แจ้งผล`, `/ตีออก`, `/เลขรวม`, `/เลขเกิน`, `/คนส่ง` ฯลฯ)
- ทดสอบ End-to-End ทั้ง LINE + Telegram ทำงานพร้อมกันในงวดเดียวกัน

---

## 5. เงื่อนไขสำคัญที่ต้องยึดถือเมื่อเริ่มพัฒนา
1. **งวดวันที่**: ยึดวันที่ปิดรับ/ออกรางวัล (`close_time` ไทม์โซน `Asia/Bangkok` UTC+7) เสมอ
2. **Pagination 1,000 แถว**: ทุก query ของ `submissions`, `user_round_history` หรือตารางสะสม ต้องใช้ Pagination (`.range()` / `fetchAllRows`) พร้อม `.order(...)` และกรอง `user_id` / ผู้ส่งใน PostgreSQL ตั้งแต่ต้น
3. **ความปลอดภัยข้อมูล DB**: ห้ามลบข้อมูลประวัติเดิม (`DELETE` / `TRUNCATE` / `DROP`) โดยไม่ได้รับอนุญาตจากผู้ใช้
4. **Deploy Edge Function**: ใช้ `--no-verify-jwt` สำหรับ `telegram-bot` เสมอ (เพราะ Telegram Webhook ไม่ได้ส่ง Supabase Auth JWT)
