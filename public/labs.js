// labs.js — Danh sách bài lab mẫu cho tab "Bài Lab" (bàn thực hành 3D).
// Mỗi lab chỉ liệt kê linh kiện + dây RIÊNG của lab; chip PIC, nguồn và
// dây nguồn mặc định lấy từ defaultBenchState(size) khi mở lab (buildLabState).
// Thêm lab mới chỉ cần thêm 1 phần tử vào mảng LABS.
// Lỗ chân RB0 (h29), vị trí điện trở/LED và dây nối đã tính bằng legsFor /
// canPlace trên board mặc định 830 và kiểm chứng bằng netlist (test q).
import { defaultBenchState, defaultProps, canPlace, parseHole, parsePsuPost } from './bench-model.js?v=20261208lbf';

export const LABS = [
  {
    id: 'led-blink',
    title: 'Điều khiển LED',
    desc: 'LED nối vào chân RB0 của PIC qua điện trở 220Ω, cathode về GND. Thạch anh 4MHz nối OSC1 (chân 13) – OSC2 (chân 14), mỗi chân thạch anh có 1 tụ gốm 22pF về GND.',
    code: `#include <xc.h>
#define _XTAL_FREQ 4000000

void main() {
  TRISB = 0;
  while (1) {
    RB0 = 1;
    __delay_ms(500);
    RB0 = 0;
    __delay_ms(500);
  }
}`,
    size: 830,
    components: [
      { id: 'R0', type: 'resistor', anchor: 'i45', rot: 0, props: { value: 220 } },
      { id: 'LED0', type: 'led', anchor: 'i52', rot: 0, props: { color: '#DC2626' } },
      // Mạch dao động thạch anh: thạch anh 4MHz nối 2 chân OSC (h34/h35,
      // hàng j là hàng còn trống trong 2 strip OSC (dưới thân chip phủ
      // hàng b–h, cách chip 1 hàng để vỏ thạch anh không đè lên chữ
      // chân); 2 tụ gốm 22pF ở hàng i, CỘT 10–20 (ngoài cột chip
      // 22–41: strip hàng i trong cột chip đã chứa chân PIC — nối strip
      // đó về GND sẽ chập chân PIC, vd a30 là strip VDD b30). Mỗi tụ
      // 1 chân về strip OSC (qua dây) và 1 chân về GND (qua dây).
      // Tụ/thạch anh hở mạch với DC nên không ảnh hưởng netlist — xung
      // nhịp lấy từ crystalFreq(state).
      { id: 'X0', type: 'crystal', anchor: 'j34', rot: 0, props: { freq: 4000000 } },
      { id: 'C0', type: 'capacitor', anchor: 'i10', rot: 0, props: { value: 22 } },
      { id: 'C1', type: 'capacitor', anchor: 'i16', rot: 0, props: { value: 22 } },
    ],
    // Quy tắc dây lab: cắm vào lỗ kề trong cùng đoạn strip (5 hàng), KHÔNG cắm trùng lỗ chân linh kiện.
    wires: [
      { id: 'LAB1-W1', a: 'a29', b: 'j45', color: '#DC2626' }, // RB0 (strip b29) -> chân điện trở (strip i45)
      { id: 'LAB1-W2', a: 'j49', b: 'j52', color: '#DC2626' }, // điện trở (strip i49) -> anode LED (strip i52)
      { id: 'LAB1-W3', a: 'j53', b: 'B-50', color: '#0F172A' }, // cathode LED (strip i53) -> GND (rail -)
      { id: 'LAB1-W4', a: 'j14', b: 'g34', color: '#059669' }, // tụ C0 (strip i14) -> OSC1 (strip i34/h34, lỗ g34 dưới thân chip như dây LCD Lab 2)
      { id: 'LAB1-W5', a: 'j10', b: 'B-10', color: '#0F172A' }, // tụ C0 (strip i10) -> GND (rail -)
      { id: 'LAB1-W6', a: 'j20', b: 'g35', color: '#059669' }, // tụ C1 (strip i20) -> OSC2 (strip i35/h35, lỗ g35 dưới thân chip)
      { id: 'LAB1-W7', a: 'j16', b: 'B-16', color: '#0F172A' }, // tụ C1 (strip i16) -> GND (rail -)
    ],
  },
  {
    id: 'led-lcd',
    title: 'Điều khiển LED + LCD',
    desc: 'LCD 16x2 chế độ 8-bit đấu sẵn: RS→RE0 (chân 8), E→RE1 (chân 9), D0→RD0 (chân 19), D1→RD1 (chân 20), D2→RD2 (chân 21), D3→RD3 (chân 22), D4→RD4 (chân 27), D5→RD5 (chân 28), D6→RD6 (chân 29), D7→RD7 (chân 30); VDD→+5V, VSS→GND. LED xanh lá → RB1 (chân 34) qua điện trở 220Ω, cathode về GND. Thạch anh 4MHz nối OSC1 (chân 13) – OSC2 (chân 14), mỗi chân thạch anh có 1 tụ gốm 22pF về GND.',
    code: `#include <xc.h>
#define _XTAL_FREQ 4000000

void LCD_WAIT() {
  __delay_us(100);
}

void LCD_CMD(unsigned char c) {
  RE0 = 0;
  PORTD = c;
  RE1 = 1;
  RE1 = 0;
  LCD_WAIT();
}

void LCD_DATA(unsigned char c) {
  RE0 = 1;
  PORTD = c;
  RE1 = 1;
  RE1 = 0;
  LCD_WAIT();
}

void main() {
  TRISB = 0;
  TRISD = 0;
  TRISE = 0;
  RB1 = 0;
  LCD_CMD(0x38);
  LCD_CMD(0x0C);
  LCD_CMD(0x01);
  LCD_CMD(0x06);
  LCD_DATA('H');
  LCD_DATA('E');
  LCD_DATA('L');
  LCD_DATA('L');
  LCD_DATA('O');
  while(1) {
    RB1 = 1;
    __delay_ms(500);
    RB1 = 0;
    __delay_ms(500);
  }
}`,
    size: { cols: 100, rows: 20, rails: true },
    components: [
      { id: 'R1', type: 'resistor', anchor: 's45', rot: 0, props: { value: 220 } },
      { id: 'LED1', type: 'led', anchor: 's52', rot: 0, props: { color: '#059669' } }, // xanh lá trong bảng màu (dropdown hiện đúng "Xanh lá")
      { id: 'LCD1', type: 'lcd', anchor: 'a77', rot: 0, props: {} },
      // Mạch dao động thạch anh: thạch anh 4MHz nối 2 chân OSC (m53/m54,
      // hàng o là hàng còn trống trong 2 strip OSC (dưới thân chip phủ
      // hàng g–m, cách chip 1 hàng để vỏ thạch anh không đè lên chữ
      // chân); 2 tụ gốm 22pF ở hàng n, CỘT 30–40 (ngoài cột chip
      // 41–60: strip hàng n trong cột chip đã chứa chân PIC — nối strip
      // đó về GND sẽ chập chân PIC, vd f44 là strip RB4 g44). Mỗi tụ
      // 1 chân về strip OSC (qua dây) và 1 chân về GND (qua dây).
      { id: 'X0', type: 'crystal', anchor: 'o53', rot: 0, props: { freq: 4000000 } },
      { id: 'C0', type: 'capacitor', anchor: 'n30', rot: 0, props: { value: 22 } },
      { id: 'C1', type: 'capacitor', anchor: 'n36', rot: 0, props: { value: 22 } },
    ],
    // Quy tắc dây lab: cắm vào lỗ kề trong cùng đoạn strip (5 hàng), KHÔNG cắm trùng lỗ chân linh kiện.
    // Bố cục board 100×20: PIC neo g41 (cột 41–60, hàng g/m); LCD neo a77
    // ở góc trên phải (thân LCD phủ cột ~66–97, hàng a–m, không đè PIC/R/LED);
    // R1 neo s45 + LED1 neo s52 ở góc dưới giữa (cách PIC 6 hàng, cách LCD ~13 cột).
    // LCD 8-bit (RS=RE0, E=RE1, D0–D7=RD0–RD7): mỗi dây nối strip của 1 chân LCD
    // tới strip của chân PIC tương ứng. Chân PIC (neo g41): RE0=m48, RE1=m49,
    // RD0=m59, RD1=m60, RD2=g60, RD3=g59, RD4=g54, RD5=g53, RD6=g52, RD7=g51.
    wires: [
      { id: 'LAB2-W1', a: 'f47', b: 't45', color: '#DC2626' }, // RB1 (strip g47) -> chân điện trở (strip s45)
      { id: 'LAB2-W2', a: 't49', b: 't52', color: '#DC2626' }, // điện trở (strip s49) -> anode LED (strip s52)
      { id: 'LAB2-W3', a: 't53', b: 'B-53', color: '#0F172A' }, // cathode LED (strip s53) -> GND (rail -)
      { id: 'LAB2-W4', a: 'b77', b: 'n48', color: '#2563EB' }, // LCD.RS (strip a77) -> RE0 (strip m48)
      { id: 'LAB2-W5', a: 'b78', b: 'n49', color: '#2563EB' }, // LCD.E (strip a78) -> RE1 (strip m49)
      { id: 'LAB2-W6', a: 'b79', b: 'n59', color: '#2563EB' }, // LCD.D0 (strip a79) -> RD0 (strip m59)
      { id: 'LAB2-W7', a: 'b80', b: 'n60', color: '#2563EB' }, // LCD.D1 (strip a80) -> RD1 (strip m60)
      { id: 'LAB2-W8', a: 'b81', b: 'i60', color: '#2563EB' }, // LCD.D2 (strip a81) -> RD2 (strip g60)
      { id: 'LAB2-W9', a: 'b82', b: 'i59', color: '#2563EB' }, // LCD.D3 (strip a82) -> RD3 (strip g59)
      { id: 'LAB2-W10', a: 'b83', b: 'i54', color: '#2563EB' }, // LCD.D4 (strip a83) -> RD4 (strip g54)
      { id: 'LAB2-W11', a: 'b84', b: 'i53', color: '#2563EB' }, // LCD.D5 (strip a84) -> RD5 (strip g53)
      { id: 'LAB2-W12', a: 'b85', b: 'i52', color: '#2563EB' }, // LCD.D6 (strip a85) -> RD6 (strip g52)
      { id: 'LAB2-W13', a: 'b86', b: 'i51', color: '#2563EB' }, // LCD.D7 (strip a86) -> RD7 (strip g51)
      { id: 'LAB2-W14', a: 'o34', b: 'l53', color: '#059669' }, // tụ C0 (strip n34) -> OSC1 (strip n53/m53, lỗ l53 dưới thân chip)
      { id: 'LAB2-W15', a: 'o30', b: 'B-30', color: '#0F172A' }, // tụ C0 (strip n30) -> GND (rail -)
      { id: 'LAB2-W16', a: 'o40', b: 'l54', color: '#059669' }, // tụ C1 (strip n40) -> OSC2 (strip n54/m54, lỗ l54 dưới thân chip)
      { id: 'LAB2-W17', a: 'o36', b: 'B-36', color: '#0F172A' }, // tụ C1 (strip n36) -> GND (rail -)
      { id: 'LAB2-W18', a: 'b76', b: 'B+76', color: '#DC2626' }, // LCD.VDD (strip a76) -> rail + (+5V)
      { id: 'LAB2-W19', a: 'b75', b: 'B-75', color: '#0F172A' }, // LCD.VSS (strip a75) -> rail - (GND)
    ],
  },
  {
    id: 'count-2x7seg',
    title: 'Đếm 00–99 trên 2 LED 7 thanh',
    desc: '2 LED 7 thanh (chung cathode) + 16 điện trở 220Ω (mỗi đoạn 1 cái, nối tiếp giữa chân PIC và chân đoạn): hàng chục nối RD0–RD7 (a→RD0, b→RD1, c→RD2, d→RD3, e→RD4, f→RD5, g→RD6, dp→RD7), hàng đơn vị nối RB0–RB7 (a→RB0, b→RB1, c→RB2, d→RB3, e→RB4, f→RB5, g→RB6, dp→RB7); chân chung cả 2 về GND. Thạch anh 4MHz nối OSC1 (chân 13) – OSC2 (chân 14), mỗi chân thạch anh có 1 tụ gốm 22pF về GND.',
    code: `#include <xc.h>
#define _XTAL_FREQ 4000000

const unsigned char seg[10] = {0x3F, 0x06, 0x5B, 0x4F, 0x66, 0x6D, 0x7D, 0x07, 0x7F, 0x6F};

void main() {
  unsigned char chuc = 0, donvi = 0;
  TRISB = 0;
  TRISD = 0;
  while (1) {
    PORTD = seg[chuc];
    PORTB = seg[donvi];
    __delay_ms(500);
    donvi++;
    if (donvi >= 10) {
      donvi = 0;
      chuc++;
      if (chuc >= 10) chuc = 0;
    }
  }
}`,
    size: { cols: 100, rows: 20, rails: true },
    components: [
      // 2 LED 7 thanh cạnh nhau, góc trên trái (cột 10–14 và 16–20,
      // hàng a/f): hàng chục bên trái (SEG0, PORTD), hàng đơn vị bên
      // phải (SEG1, PORTB) — đọc trái sang phải là chục rồi đơn vị.
      // Mỗi đoạn nối tiếp 1 điện trở 220Ω về chân PIC (đúng mạch thật:
      // dòng đoạn ≈ (5−2)/(220+10) ≈ 13mA, không cháy đoạn/chân PIC).
      // Điện trở R0–R7 cho 8 đoạn SEG0 (a,b,c,d,e,f,g,dp), R10–R17 cho
      // 8 đoạn SEG1 (số 1 ở đầu = SEG1/hàng đơn vị). 2 dãy DỌC (rot=1)
      // ở vùng trống giữa bàn: SEG0 cột 21–28, SEG1 cột 30–37; mỗi
      // điện trở 2 chân L1/L2 cùng cột, L1 hàng h, L2 hàng l (cách
      // 4 hàng). Thứ tự cột đã tối ưu để dây ít chéo nhất (SEG0:
      // e,f,g,a,b,dp,d,c; SEG1: e,f,g,a,dp,b,c,d).
      { id: 'SEG0', type: 'sevenseg', anchor: 'a10', rot: 0, props: { common: 'cathode' } },
      { id: 'SEG1', type: 'sevenseg', anchor: 'a16', rot: 0, props: { common: 'cathode' } },
      // Mạch dao động thạch anh (y hệt Lab 2: cùng board 100×20, cùng
      // neo PIC g41): thạch anh 4MHz nối 2 chân OSC (m53/m54, hàng o
      // là hàng còn trống trong 2 strip OSC (dưới thân chip phủ hàng
      // g–m, cách chip 1 hàng để vỏ thạch anh không đè lên chữ chân);
      // 2 tụ gốm 22pF ở hàng p, CỘT 56–66 (dưới chip, ngoài vùng dây
      // của 2 dãy điện trở; mỗi tụ 1 chân về strip OSC (qua dây) và
      // 1 chân về GND. Dây tụ cắm lỗ kề hàng q.
      { id: 'X0', type: 'crystal', anchor: 'o53', rot: 0, props: { freq: 4000000 } },
      { id: 'C0', type: 'capacitor', anchor: 'p56', rot: 0, props: { value: 22 } },
      { id: 'C1', type: 'capacitor', anchor: 'p62', rot: 0, props: { value: 22 } },
      // 16 điện trở hạn dòng 220Ω (mỗi đoạn 7 thanh 1 cái), dựng DỌC
      // (rot=1): L1 ở lỗ neo (hàng h), L2 cách 4 hàng (hàng l).
      // Dây cắm vào lỗ kề cùng strip với chân điện trở (không cắm
      // trùng lỗ chân): phía PIC vào lỗ hàng i (kề L1), phía 7 thanh
      // vào lỗ hàng o (kề L2), theo đúng tiền lệ Lab 1 (R0: dây vào
      // j45/j49 kề chân i45/i49).
      { id: 'R0', type: 'resistor', anchor: 'h24', rot: 1, props: { value: 220 } },
      { id: 'R1', type: 'resistor', anchor: 'h25', rot: 1, props: { value: 220 } },
      { id: 'R2', type: 'resistor', anchor: 'h28', rot: 1, props: { value: 220 } },
      { id: 'R3', type: 'resistor', anchor: 'h27', rot: 1, props: { value: 220 } },
      { id: 'R4', type: 'resistor', anchor: 'h21', rot: 1, props: { value: 220 } },
      { id: 'R5', type: 'resistor', anchor: 'h22', rot: 1, props: { value: 220 } },
      { id: 'R6', type: 'resistor', anchor: 'h23', rot: 1, props: { value: 220 } },
      { id: 'R7', type: 'resistor', anchor: 'h26', rot: 1, props: { value: 220 } },
      { id: 'R10', type: 'resistor', anchor: 'h33', rot: 1, props: { value: 220 } },
      { id: 'R11', type: 'resistor', anchor: 'h35', rot: 1, props: { value: 220 } },
      { id: 'R12', type: 'resistor', anchor: 'h36', rot: 1, props: { value: 220 } },
      { id: 'R13', type: 'resistor', anchor: 'h37', rot: 1, props: { value: 220 } },
      { id: 'R14', type: 'resistor', anchor: 'h30', rot: 1, props: { value: 220 } },
      { id: 'R15', type: 'resistor', anchor: 'h31', rot: 1, props: { value: 220 } },
      { id: 'R16', type: 'resistor', anchor: 'h32', rot: 1, props: { value: 220 } },
      { id: 'R17', type: 'resistor', anchor: 'h34', rot: 1, props: { value: 220 } },
    ],
    // Quy tắc dây lab: cắm vào lỗ kề trong cùng đoạn strip (5 hàng), KHÔNG cắm trùng lỗ chân linh kiện.
    // Chân PIC (neo g41): RD0=m59, RD1=m60, RD2=g60, RD3=g59, RD4=g54,
    // RD5=g53, RD6=g52, RD7=g51; RB0=g48, RB1=g47, RB2=g46, RB3=g45,
    // RB4=g44, RB5=g43, RB6=g42, RB7=g41. Chân 7 thanh: SEG0 a–dp ở
    // hàng a (a10–a14), e/f/g/COM ở hàng f (f10–f13); SEG1 a–dp ở hàng
    // a (a16–a20), e/f/g/COM ở hàng f (f16–f19). Đầu dây phía 7 thanh
    // lấy lỗ kề hàng b (cho chân hàng a) hoặc hàng g (cho chân hàng f);
    // đầu dây phía PIC lấy lỗ kề hàng l (cho chân hàng m) hoặc hàng f
    // (cho chân hàng g) — theo đúng tiền lệ Lab 2 (dây LCD/OSC cũng
    // cắm lỗ dưới thân chip). Dây COM lấy lỗ kề hàng j (không lấy
    // hàng g) để không chéo với quạt dây 7 thanh.
    // Mỗi đoạn 7 thanh đi qua 1 điện trở 220Ω nối tiếp: chân PIC -> L1
    // của điện trở, L2 của điện trở -> chân đoạn. Điện trở dựng dọc
    // (rot=1): L1 hàng h, L2 hàng l; đầu dây phía PIC vào lỗ hàng i
    // (kề L1), đầu dây phía 7 thanh vào lỗ hàng o (kề L2).
    wires: [
      // SEG0 (hàng chục) -> PORTD, mỗi đoạn qua 1 điện trở 220Ω
      { id: 'LAB3-W1', a: 'l59', b: 'i24', color: '#2563EB' }, // RD0 -> R0.L1 (strip S2c59 / S1c24)
      { id: 'LAB3-W2', a: 'o24', b: 'b10', color: '#2563EB' }, // R0.L2 (strip S2c24) -> SEG0.a
      { id: 'LAB3-W3', a: 'l60', b: 'i25', color: '#2563EB' }, // RD1 -> R1.L1 (strip S2c60 / S1c25)
      { id: 'LAB3-W4', a: 'o25', b: 'b11', color: '#2563EB' }, // R1.L2 (strip S2c25) -> SEG0.b
      { id: 'LAB3-W5', a: 'f60', b: 'i28', color: '#2563EB' }, // RD2 -> R2.L1 (strip S1c60 / S1c28)
      { id: 'LAB3-W6', a: 'o28', b: 'b12', color: '#2563EB' }, // R2.L2 (strip S2c28) -> SEG0.c
      { id: 'LAB3-W7', a: 'f59', b: 'i27', color: '#2563EB' }, // RD3 -> R3.L1 (strip S1c59 / S1c27)
      { id: 'LAB3-W8', a: 'o27', b: 'b13', color: '#2563EB' }, // R3.L2 (strip S2c27) -> SEG0.d
      { id: 'LAB3-W9', a: 'f54', b: 'i21', color: '#2563EB' }, // RD4 -> R4.L1 (strip S1c54 / S1c21)
      { id: 'LAB3-W10', a: 'o21', b: 'g10', color: '#2563EB' }, // R4.L2 (strip S2c21) -> SEG0.e
      { id: 'LAB3-W11', a: 'f53', b: 'i22', color: '#2563EB' }, // RD5 -> R5.L1 (strip S1c53 / S1c22)
      { id: 'LAB3-W12', a: 'o22', b: 'g11', color: '#2563EB' }, // R5.L2 (strip S2c22) -> SEG0.f
      { id: 'LAB3-W13', a: 'f52', b: 'i23', color: '#2563EB' }, // RD6 -> R6.L1 (strip S1c52 / S1c23)
      { id: 'LAB3-W14', a: 'o23', b: 'g12', color: '#2563EB' }, // R6.L2 (strip S2c23) -> SEG0.g
      { id: 'LAB3-W15', a: 'f51', b: 'i26', color: '#2563EB' }, // RD7 -> R7.L1 (strip S1c51 / S1c26)
      { id: 'LAB3-W16', a: 'o26', b: 'b14', color: '#2563EB' }, // R7.L2 (strip S2c26) -> SEG0.dp
      { id: 'LAB3-W17', a: 'j13', b: 'B-13', color: '#0F172A' }, // SEG0.COM (strip S1c13) -> GND (rail -)
      // SEG1 (hàng đơn vị) -> PORTB, mỗi đoạn qua 1 điện trở 220Ω
      { id: 'LAB3-W18', a: 'f48', b: 'i33', color: '#2563EB' }, // RB0 -> R10.L1 (strip S1c48 / S1c33)
      { id: 'LAB3-W19', a: 'o33', b: 'b16', color: '#2563EB' }, // R10.L2 (strip S2c33) -> SEG1.a
      { id: 'LAB3-W20', a: 'f47', b: 'i35', color: '#2563EB' }, // RB1 -> R11.L1 (strip S1c47 / S1c35)
      { id: 'LAB3-W21', a: 'o35', b: 'b17', color: '#2563EB' }, // R11.L2 (strip S2c35) -> SEG1.b
      { id: 'LAB3-W22', a: 'f46', b: 'i36', color: '#2563EB' }, // RB2 -> R12.L1 (strip S1c46 / S1c36)
      { id: 'LAB3-W23', a: 'o36', b: 'b18', color: '#2563EB' }, // R12.L2 (strip S2c36) -> SEG1.c
      { id: 'LAB3-W24', a: 'f45', b: 'i37', color: '#2563EB' }, // RB3 -> R13.L1 (strip S1c45 / S1c37)
      { id: 'LAB3-W25', a: 'o37', b: 'b19', color: '#2563EB' }, // R13.L2 (strip S2c37) -> SEG1.d
      { id: 'LAB3-W26', a: 'f44', b: 'i30', color: '#2563EB' }, // RB4 -> R14.L1 (strip S1c44 / S1c30)
      { id: 'LAB3-W27', a: 'o30', b: 'g16', color: '#2563EB' }, // R14.L2 (strip S2c30) -> SEG1.e
      { id: 'LAB3-W28', a: 'f43', b: 'i31', color: '#2563EB' }, // RB5 -> R15.L1 (strip S1c43 / S1c31)
      { id: 'LAB3-W29', a: 'o31', b: 'g17', color: '#2563EB' }, // R15.L2 (strip S2c31) -> SEG1.f
      { id: 'LAB3-W30', a: 'f42', b: 'i32', color: '#2563EB' }, // RB6 -> R16.L1 (strip S1c42 / S1c32)
      { id: 'LAB3-W31', a: 'o32', b: 'g18', color: '#2563EB' }, // R16.L2 (strip S2c32) -> SEG1.g
      { id: 'LAB3-W32', a: 'f41', b: 'i34', color: '#2563EB' }, // RB7 -> R17.L1 (strip S1c41 / S1c34)
      { id: 'LAB3-W33', a: 'o34', b: 'b20', color: '#2563EB' }, // R17.L2 (strip S2c34) -> SEG1.dp
      { id: 'LAB3-W34', a: 'j19', b: 'B-19', color: '#0F172A' }, // SEG1.COM (strip S1c19) -> GND (rail -)
      // Mạch dao động (tụ đã dời xuống hàng p, cột 56–66)
      { id: 'LAB3-W35', a: 'q60', b: 'l53', color: '#059669' }, // tụ C0 (strip S3c60) -> OSC1 (strip S2c53, lỗ l53 dưới thân chip)
      { id: 'LAB3-W36', a: 'q56', b: 'B-56', color: '#0F172A' }, // tụ C0 (strip S3c56) -> GND (rail -)
      { id: 'LAB3-W37', a: 'q66', b: 'l54', color: '#059669' }, // tụ C1 (strip S3c66) -> OSC2 (strip S2c54, lỗ l54 dưới thân chip)
      { id: 'LAB3-W38', a: 'q62', b: 'B-62', color: '#0F172A' }, // tụ C1 (strip S3c62) -> GND (rail -)
    ],
  },
  {
    id: 'alu-tinh-toan',
    title: 'ALU tính toán',
    desc: 'LCD 16x2 chế độ 8-bit đấu sẵn: RS→RE0 (chân 8), E→RE1 (chân 9), D0→RD0 (chân 19), D1→RD1 (chân 20), D2→RD2 (chân 21), D3→RD3 (chân 22), D4→RD4 (chân 27), D5→RD5 (chân 28), D6→RD6 (chân 29), D7→RD7 (chân 30); VDD→+5V, VSS→GND. Thạch anh 4MHz nối OSC1 (chân 13) – OSC2 (chân 14), mỗi chân thạch anh có 1 tụ gốm 22pF về GND.',
    code: `#include <xc.h>
#define _XTAL_FREQ 4000000

void LCD_WAIT() {
  __delay_us(100);
}

void LCD_CMD(unsigned char c) {
  RE0 = 0;
  PORTD = c;
  RE1 = 1;
  RE1 = 0;
  LCD_WAIT();
}

void LCD_DATA(unsigned char c) {
  RE0 = 1;
  PORTD = c;
  RE1 = 1;
  RE1 = 0;
  LCD_WAIT();
}

void main() {
  unsigned char kq;
  TRISD = 0;
  TRISE = 0;
  LCD_CMD(0x38);
  LCD_CMD(0x0C);
  LCD_CMD(0x01);
  LCD_CMD(0x06);
  while (1) {
    kq = 4 + 2;
    LCD_CMD(0x01);
    __delay_ms(2);
    LCD_DATA('4');
    LCD_DATA('+');
    LCD_DATA('2');
    LCD_DATA('=');
    LCD_DATA('0' + kq);
    __delay_ms(1500);
    kq = 7 - 2;
    LCD_CMD(0x01);
    __delay_ms(2);
    LCD_DATA('7');
    LCD_DATA('-');
    LCD_DATA('2');
    LCD_DATA('=');
    LCD_DATA('0' + kq);
    __delay_ms(1500);
    kq = 3 & 5;
    LCD_CMD(0x01);
    __delay_ms(2);
    LCD_DATA('3');
    LCD_DATA(' ');
    LCD_DATA('A');
    LCD_DATA('N');
    LCD_DATA('D');
    LCD_DATA(' ');
    LCD_DATA('5');
    LCD_DATA('=');
    LCD_DATA('0' + kq);
    __delay_ms(1500);
    kq = 6 + 4 - 3;
    LCD_CMD(0x01);
    __delay_ms(2);
    LCD_DATA('6');
    LCD_DATA('+');
    LCD_DATA('4');
    LCD_DATA('-');
    LCD_DATA('3');
    LCD_DATA('=');
    LCD_DATA('0' + kq);
    __delay_ms(1500);
    kq = (4 & 3) | 1;
    LCD_CMD(0x01);
    __delay_ms(2);
    LCD_DATA('4');
    LCD_DATA(' ');
    LCD_DATA('A');
    LCD_DATA('N');
    LCD_DATA('D');
    LCD_DATA(' ');
    LCD_DATA('3');
    LCD_DATA(' ');
    LCD_DATA('O');
    LCD_DATA('R');
    LCD_DATA(' ');
    LCD_DATA('1');
    LCD_DATA('=');
    LCD_DATA('0' + kq);
    __delay_ms(1500);
  }
}`,
    size: { cols: 100, rows: 20, rails: true },
    components: [
      { id: 'LCD1', type: 'lcd', anchor: 'a77', rot: 0, props: {} },
      // Mạch dao động thạch anh (y hệt Lab 2: cùng board 100×20, cùng
      // neo PIC g41): thạch anh 4MHz nối 2 chân OSC (m53/m54, hàng o
      // là hàng còn trống trong 2 strip OSC (dưới thân chip phủ hàng
      // g–m, cách chip 1 hàng để vỏ thạch anh không đè lên chữ chân);
      // 2 tụ gốm 22pF ở hàng n, CỘT 30–40 (ngoài cột chip
      // 41–60). Mỗi tụ 1 chân về strip OSC (qua dây) và 1 chân về GND.
      { id: 'X0', type: 'crystal', anchor: 'o53', rot: 0, props: { freq: 4000000 } },
      { id: 'C0', type: 'capacitor', anchor: 'n30', rot: 0, props: { value: 22 } },
      { id: 'C1', type: 'capacitor', anchor: 'n36', rot: 0, props: { value: 22 } },
    ],
    // Quy tắc dây lab: cắm vào lỗ kề trong cùng đoạn strip (5 hàng), KHÔNG cắm trùng lỗ chân linh kiện.
    // LCD 8-bit (RS=RE0, E=RE1, D0–D7=RD0–RD7) — dây y hệt Lab 2 (W4–W13);
    // dao động y hệt Lab 2 (W14–W17). Chân PIC (neo g41): RE0=m48, RE1=m49,
    // RD0=m59, RD1=m60, RD2=g60, RD3=g59, RD4=g54, RD5=g53, RD6=g52, RD7=g51.
    wires: [
      { id: 'LAB4-W1', a: 'b77', b: 'n48', color: '#2563EB' }, // LCD.RS (strip a77) -> RE0 (strip m48)
      { id: 'LAB4-W2', a: 'b78', b: 'n49', color: '#2563EB' }, // LCD.E (strip a78) -> RE1 (strip m49)
      { id: 'LAB4-W3', a: 'b79', b: 'n59', color: '#2563EB' }, // LCD.D0 (strip a79) -> RD0 (strip m59)
      { id: 'LAB4-W4', a: 'b80', b: 'n60', color: '#2563EB' }, // LCD.D1 (strip a80) -> RD1 (strip m60)
      { id: 'LAB4-W5', a: 'b81', b: 'i60', color: '#2563EB' }, // LCD.D2 (strip a81) -> RD2 (strip g60)
      { id: 'LAB4-W6', a: 'b82', b: 'i59', color: '#2563EB' }, // LCD.D3 (strip a82) -> RD3 (strip g59)
      { id: 'LAB4-W7', a: 'b83', b: 'i54', color: '#2563EB' }, // LCD.D4 (strip a83) -> RD4 (strip g54)
      { id: 'LAB4-W8', a: 'b84', b: 'i53', color: '#2563EB' }, // LCD.D5 (strip a84) -> RD5 (strip g53)
      { id: 'LAB4-W9', a: 'b85', b: 'i52', color: '#2563EB' }, // LCD.D6 (strip a85) -> RD6 (strip g52)
      { id: 'LAB4-W10', a: 'b86', b: 'i51', color: '#2563EB' }, // LCD.D7 (strip a86) -> RD7 (strip g51)
      { id: 'LAB4-W11', a: 'o34', b: 'l53', color: '#059669' }, // tụ C0 (strip n34) -> OSC1 (strip n53/m53, lỗ l53 dưới thân chip)
      { id: 'LAB4-W12', a: 'o30', b: 'B-30', color: '#0F172A' }, // tụ C0 (strip n30) -> GND (rail -)
      { id: 'LAB4-W13', a: 'o40', b: 'l54', color: '#059669' }, // tụ C1 (strip n40) -> OSC2 (strip n54/m54, lỗ l54 dưới thân chip)
      { id: 'LAB4-W14', a: 'o36', b: 'B-36', color: '#0F172A' }, // tụ C1 (strip n36) -> GND (rail -)
      { id: 'LAB4-W15', a: 'b76', b: 'B+76', color: '#DC2626' }, // LCD.VDD (strip a76) -> rail + (+5V)
      { id: 'LAB4-W16', a: 'b75', b: 'B-75', color: '#0F172A' }, // LCD.VSS (strip a75) -> rail - (GND)
    ],
  },
  {
    id: 'chay-tung-lenh',
    title: 'Chạy từng lệnh',
    desc: 'LCD 16x2 chế độ 8-bit đấu sẵn: RS→RE0 (chân 8), E→RE1 (chân 9), D0→RD0 (chân 19), D1→RD1 (chân 20), D2→RD2 (chân 21), D3→RD3 (chân 22), D4→RD4 (chân 27), D5→RD5 (chân 28), D6→RD6 (chân 29), D7→RD7 (chân 30); VDD→+5V, VSS→GND. Thạch anh 4MHz nối OSC1 (chân 13) – OSC2 (chân 14), mỗi chân thạch anh có 1 tụ gốm 22pF về GND.',
    code: `#include <xc.h>
#define _XTAL_FREQ 4000000

// BÀI LAB: Chạy từng lệnh — xem chu trình Fetch – Decode – Execute.
// Cách học:
//   1. Bấm "Nạp & chạy": LCD hiện "4+2=6" (kết quả cuối cùng).
//   2. Bấm "Dừng", rồi bấm "Chạy từng lệnh" nhiều lần: mỗi lần bấm là
//      1 lệnh được thực thi. Xem LCD và biến thay đổi từng bước.
//   3. Đặt breakpoint (chấm đỏ) ở dòng "kq = a + b;" rồi bấm
//      "Nạp & chạy": chương trình dừng đúng chỗ đó, bấm "Chạy tiếp"
//      để chạy nốt.
// Trình tự 3 bước trong main (như mục 2.6 trong bài giảng):
//   Bước 1 - LOAD A: nạp 4 vào thanh ghi A.
//   Bước 2 - LOAD B: nạp 2 vào thanh ghi B.
//   Bước 3 - ADD: cộng A + B, kết quả 6 vào thanh ghi C.

void LCD_WAIT() {
  __delay_us(100);
}

void LCD_CMD(unsigned char c) {
  RE0 = 0;
  PORTD = c;
  RE1 = 1;
  RE1 = 0;
  LCD_WAIT();
}

void LCD_DATA(unsigned char c) {
  RE0 = 1;
  PORTD = c;
  RE1 = 1;
  RE1 = 0;
  LCD_WAIT();
}

void main() {
  unsigned char a;
  unsigned char b;
  unsigned char kq;
  TRISD = 0;
  TRISE = 0;
  LCD_CMD(0x38);
  LCD_CMD(0x0C);
  LCD_CMD(0x01);
  LCD_CMD(0x06);
  a = 4;       // Bước 1 - LOAD A
  b = 2;       // Bước 2 - LOAD B
  kq = a + b;  // Bước 3 - ADD (kq = 6)
  LCD_DATA('4');
  LCD_DATA('+');
  LCD_DATA('2');
  LCD_DATA('=');
  LCD_DATA('0' + kq);
  while (1) {
  }
}`,
    size: { cols: 100, rows: 20, rails: true },
    components: [
      { id: 'LCD1', type: 'lcd', anchor: 'a77', rot: 0, props: {} },
      // Mạch dao động thạch anh (y hệt Lab 2/4).
      { id: 'X0', type: 'crystal', anchor: 'o53', rot: 0, props: { freq: 4000000 } },
      { id: 'C0', type: 'capacitor', anchor: 'n30', rot: 0, props: { value: 22 } },
      { id: 'C1', type: 'capacitor', anchor: 'n36', rot: 0, props: { value: 22 } },
    ],
    // Quy tắc dây lab: cắm vào lỗ kề trong cùng đoạn strip (5 hàng), KHÔNG cắm trùng lỗ chân linh kiện.
    // LCD 8-bit y hệt Lab 2/4; dao động y hệt Lab 2/4.
    wires: [
      { id: 'LAB5-W1', a: 'b77', b: 'n48', color: '#2563EB' }, // LCD.RS (strip a77) -> RE0 (strip m48)
      { id: 'LAB5-W2', a: 'b78', b: 'n49', color: '#2563EB' }, // LCD.E (strip a78) -> RE1 (strip m49)
      { id: 'LAB5-W3', a: 'b79', b: 'n59', color: '#2563EB' }, // LCD.D0 (strip a79) -> RD0 (strip m59)
      { id: 'LAB5-W4', a: 'b80', b: 'n60', color: '#2563EB' }, // LCD.D1 (strip a80) -> RD1 (strip m60)
      { id: 'LAB5-W5', a: 'b81', b: 'i60', color: '#2563EB' }, // LCD.D2 (strip a81) -> RD2 (strip g60)
      { id: 'LAB5-W6', a: 'b82', b: 'i59', color: '#2563EB' }, // LCD.D3 (strip a82) -> RD3 (strip g59)
      { id: 'LAB5-W7', a: 'b83', b: 'i54', color: '#2563EB' }, // LCD.D4 (strip a83) -> RD4 (strip g54)
      { id: 'LAB5-W8', a: 'b84', b: 'i53', color: '#2563EB' }, // LCD.D5 (strip a84) -> RD5 (strip g53)
      { id: 'LAB5-W9', a: 'b85', b: 'i52', color: '#2563EB' }, // LCD.D6 (strip a85) -> RD6 (strip g52)
      { id: 'LAB5-W10', a: 'b86', b: 'i51', color: '#2563EB' }, // LCD.D7 (strip a86) -> RD7 (strip g51)
      { id: 'LAB5-W11', a: 'o34', b: 'l53', color: '#059669' }, // tụ C0 (strip n34) -> OSC1 (strip n53/m53, lỗ l53 dưới thân chip)
      { id: 'LAB5-W12', a: 'o30', b: 'B-30', color: '#0F172A' }, // tụ C0 (strip n30) -> GND (rail -)
      { id: 'LAB5-W13', a: 'o40', b: 'l54', color: '#059669' }, // tụ C1 (strip n40) -> OSC2 (strip n54/m54, lỗ l54 dưới thân chip)
      { id: 'LAB5-W14', a: 'o36', b: 'B-36', color: '#0F172A' }, // tụ C1 (strip n36) -> GND (rail -)
      { id: 'LAB5-W15', a: 'b76', b: 'B+76', color: '#DC2626' }, // LCD.VDD (strip a76) -> rail + (+5V)
      { id: 'LAB5-W16', a: 'b75', b: 'B-75', color: '#0F172A' }, // LCD.VSS (strip a75) -> rail - (GND)
    ],
  },
  {
    id: 'nhap-xu-ly-xuat',
    title: 'Nhập – Xử lý – Xuất',
    desc: 'Nút nhấn nối RB0 (chân 33), đầu còn lại về GND (nhấn = mức 0). LED xanh lá → RB1 (chân 34) qua điện trở 220Ω, cathode về GND. LCD 16x2 chế độ 8-bit đấu sẵn: RS→RE0 (chân 8), E→RE1 (chân 9), D0→RD0 (chân 19), D1→RD1 (chân 20), D2→RD2 (chân 21), D3→RD3 (chân 22), D4→RD4 (chân 27), D5→RD5 (chân 28), D6→RD6 (chân 29), D7→RD7 (chân 30); VDD→+5V, VSS→GND. Thạch anh 4MHz nối OSC1 (chân 13) – OSC2 (chân 14), mỗi chân thạch anh có 1 tụ gốm 22pF về GND.',
    code: `#include <xc.h>
#define _XTAL_FREQ 4000000

void LCD_WAIT() {
  __delay_us(100);
}

void LCD_CMD(unsigned char c) {
  RE0 = 0;
  PORTD = c;
  RE1 = 1;
  RE1 = 0;
  LCD_WAIT();
}

void LCD_DATA(unsigned char c) {
  RE0 = 1;
  PORTD = c;
  RE1 = 1;
  RE1 = 0;
  LCD_WAIT();
}

void main() {
  unsigned char chuc = 0;
  unsigned char donvi = 0;
  unsigned char led = 0;
  TRISB = 0x01;
  TRISD = 0;
  TRISE = 0;
  RB1 = 0;
  LCD_CMD(0x38);
  LCD_CMD(0x0C);
  LCD_CMD(0x01);
  LCD_CMD(0x06);
  LCD_DATA('D');
  LCD_DATA('E');
  LCD_DATA('M');
  LCD_DATA(':');
  LCD_DATA(' ');
  LCD_DATA('0');
  LCD_DATA('0');
  while (1) {
    if (RB0 == 0) {
      donvi++;
      if (donvi >= 10) {
        donvi = 0;
        chuc++;
        if (chuc >= 10) chuc = 0;
      }
      LCD_CMD(0x02);
      LCD_DATA('D');
      LCD_DATA('E');
      LCD_DATA('M');
      LCD_DATA(':');
      LCD_DATA(' ');
      LCD_DATA('0' + chuc);
      LCD_DATA('0' + donvi);
      if (led == 0) {
        led = 1;
        RB1 = 1;
      } else {
        led = 0;
        RB1 = 0;
      }
      while (RB0 == 0) {
      }
      __delay_ms(20);
    }
  }
}`,
    size: { cols: 100, rows: 20, rails: true },
    components: [
      { id: 'R1', type: 'resistor', anchor: 's45', rot: 0, props: { value: 220 } },
      { id: 'LED1', type: 'led', anchor: 's52', rot: 0, props: { color: '#059669' } }, // xanh lá trong bảng màu
      { id: 'LCD1', type: 'lcd', anchor: 'a77', rot: 0, props: {} },
      // Mạch dao động thạch anh (y hệt Lab 2/4/5).
      { id: 'X0', type: 'crystal', anchor: 'o53', rot: 0, props: { freq: 4000000 } },
      { id: 'C0', type: 'capacitor', anchor: 'n30', rot: 0, props: { value: 22 } },
      { id: 'C1', type: 'capacitor', anchor: 'n36', rot: 0, props: { value: 22 } },
      // Nút nhấn ở hàng p (đoạn strip p-t, KHÔNG chứa chân PIC — chân PIC
      // ở hàng g/m, đoạn f-j/k-o). p60/p61 không trùng strip với R1/LED1
      // (hàng s) hay LCD (hàng a). T1 -> RB0, T2 -> GND (active-low:
      // nhấn = 0, thả = 1 nhờ pull-up).
      { id: 'BTN0', type: 'button', anchor: 'p60', rot: 0, props: {} },
    ],
    // Quy tắc dây lab: cắm vào lỗ kề trong cùng đoạn strip (5 hàng), KHÔNG cắm trùng lỗ chân linh kiện.
    // LED y hệt Lab 2 (W1–W3); LCD 8-bit y hệt Lab 2 (W4–W13); dao động
    // y hệt Lab 2 (W16–W19). Nút nhấn: T1 (p60) -> RB0 (g48) qua lỗ kề
    // q60/i48; T2 (p61) -> GND qua lỗ kề q61. Chân PIC (neo g41):
    // RB0=g48, RB1=g47; RE0=m48, RE1=m49; RD0=m59, RD1=m60, RD2=g60,
    // RD3=g59, RD4=g54, RD5=g53, RD6=g52, RD7=g51.
    wires: [
      { id: 'LAB6-W1', a: 'f47', b: 't45', color: '#DC2626' }, // RB1 (strip g47) -> chân điện trở (strip s45)
      { id: 'LAB6-W2', a: 't49', b: 't52', color: '#DC2626' }, // điện trở (strip s49) -> anode LED (strip s52)
      { id: 'LAB6-W3', a: 't53', b: 'B-53', color: '#0F172A' }, // cathode LED (strip s53) -> GND (rail -)
      { id: 'LAB6-W4', a: 'b77', b: 'n48', color: '#2563EB' }, // LCD.RS (strip a77) -> RE0 (strip m48)
      { id: 'LAB6-W5', a: 'b78', b: 'n49', color: '#2563EB' }, // LCD.E (strip a78) -> RE1 (strip m49)
      { id: 'LAB6-W6', a: 'b79', b: 'n59', color: '#2563EB' }, // LCD.D0 (strip a79) -> RD0 (strip m59)
      { id: 'LAB6-W7', a: 'b80', b: 'n60', color: '#2563EB' }, // LCD.D1 (strip a80) -> RD1 (strip m60)
      { id: 'LAB6-W8', a: 'b81', b: 'i60', color: '#2563EB' }, // LCD.D2 (strip a81) -> RD2 (strip g60)
      { id: 'LAB6-W9', a: 'b82', b: 'i59', color: '#2563EB' }, // LCD.D3 (strip a82) -> RD3 (strip g59)
      { id: 'LAB6-W10', a: 'b83', b: 'i54', color: '#2563EB' }, // LCD.D4 (strip a83) -> RD4 (strip g54)
      { id: 'LAB6-W11', a: 'b84', b: 'i53', color: '#2563EB' }, // LCD.D5 (strip a84) -> RD5 (strip g53)
      { id: 'LAB6-W12', a: 'b85', b: 'i52', color: '#2563EB' }, // LCD.D6 (strip a85) -> RD6 (strip g52)
      { id: 'LAB6-W13', a: 'b86', b: 'i51', color: '#2563EB' }, // LCD.D7 (strip a86) -> RD7 (strip g51)
      { id: 'LAB6-W14', a: 'q60', b: 'i48', color: '#F59E0B' }, // nút T1 (strip p60) -> RB0 (strip g48)
      { id: 'LAB6-W15', a: 'q61', b: 'B-61', color: '#0F172A' }, // nút T2 (strip p61) -> GND (rail -)
      { id: 'LAB6-W16', a: 'o34', b: 'l53', color: '#059669' }, // tụ C0 (strip n34) -> OSC1 (strip n53/m53, lỗ l53 dưới thân chip)
      { id: 'LAB6-W17', a: 'o30', b: 'B-30', color: '#0F172A' }, // tụ C0 (strip n30) -> GND (rail -)
      { id: 'LAB6-W18', a: 'o40', b: 'l54', color: '#059669' }, // tụ C1 (strip n40) -> OSC2 (strip n54/m54, lỗ l54 dưới thân chip)
      { id: 'LAB6-W19', a: 'o36', b: 'B-36', color: '#0F172A' }, // tụ C1 (strip n36) -> GND (rail -)
      { id: 'LAB6-W20', a: 'b76', b: 'B+76', color: '#DC2626' }, // LCD.VDD (strip a76) -> rail + (+5V)
      { id: 'LAB6-W21', a: 'b75', b: 'B-75', color: '#0F172A' }, // LCD.VSS (strip a75) -> rail - (GND)
    ],
  },
  {
    id: 'lcd-4bit',
    title: 'LCD 4-bit',
    desc: 'LCD 16x2 chế độ 4-bit đấu sẵn: RS→RE0 (chân 8), E→RE1 (chân 9), D4→RD4 (chân 27), D5→RD5 (chân 28), D6→RD6 (chân 29), D7→RD7 (chân 30); VDD→+5V, VSS→GND; D0–D3 không đấu. Thạch anh 4MHz nối OSC1 (chân 13) – OSC2 (chân 14), mỗi chân thạch anh có 1 tụ gốm 22pF về GND.',
    code: `#include <xc.h>
#define _XTAL_FREQ 4000000

void LCD_WAIT() {
  __delay_us(100);
}

void LCD_NIBBLE(unsigned char c) {
  PORTD = c & 0xF0;
  RE1 = 1;
  RE1 = 0;
  LCD_WAIT();
}

void LCD_CMD(unsigned char c) {
  RE0 = 0;
  LCD_NIBBLE(c);
  LCD_NIBBLE(c << 4);
}

void LCD_DATA(unsigned char c) {
  RE0 = 1;
  LCD_NIBBLE(c);
  LCD_NIBBLE(c << 4);
}

void main() {
  TRISD = 0;
  TRISE = 0;
  __delay_ms(20);
  LCD_CMD(0x33);
  LCD_CMD(0x32);
  LCD_CMD(0x28);
  LCD_CMD(0x0C);
  LCD_CMD(0x01);
  LCD_CMD(0x06);
  LCD_DATA('H');
  LCD_DATA('E');
  LCD_DATA('L');
  LCD_DATA('L');
  LCD_DATA('O');
  while (1) {
  }
}`,
    size: { cols: 100, rows: 20, rails: true },
    components: [
      { id: 'LCD1', type: 'lcd', anchor: 'a77', rot: 0, props: {} },
      // Mạch dao động thạch anh (y hệt Lab 2/4/5/6).
      { id: 'X0', type: 'crystal', anchor: 'o53', rot: 0, props: { freq: 4000000 } },
      { id: 'C0', type: 'capacitor', anchor: 'n30', rot: 0, props: { value: 22 } },
      { id: 'C1', type: 'capacitor', anchor: 'n36', rot: 0, props: { value: 22 } },
    ],
    // Quy tắc dây lab: cắm vào lỗ kề trong cùng đoạn strip (5 hàng), KHÔNG cắm trùng lỗ chân linh kiện.
    // LCD 4-bit: chỉ RS, E, D4–D7 (D0–D3 KHÔNG đấu — chuẩn HD44780, dữ
    // liệu đi 2 nibble trên 4 dây D4–D7). Dây lấy đúng các dây tương ứng
    // của Lab 2: RS (b77->n48), E (b78->n49), D4 (b83->i54), D5 (b84->i53),
    // D6 (b85->i52), D7 (b86->i51). Dao động y hệt Lab 2.
    wires: [
      { id: 'LAB7-W1', a: 'b77', b: 'n48', color: '#2563EB' }, // LCD.RS (strip a77) -> RE0 (strip m48)
      { id: 'LAB7-W2', a: 'b78', b: 'n49', color: '#2563EB' }, // LCD.E (strip a78) -> RE1 (strip m49)
      { id: 'LAB7-W3', a: 'b83', b: 'i54', color: '#2563EB' }, // LCD.D4 (strip a83) -> RD4 (strip g54)
      { id: 'LAB7-W4', a: 'b84', b: 'i53', color: '#2563EB' }, // LCD.D5 (strip a84) -> RD5 (strip g53)
      { id: 'LAB7-W5', a: 'b85', b: 'i52', color: '#2563EB' }, // LCD.D6 (strip a85) -> RD6 (strip g52)
      { id: 'LAB7-W6', a: 'b86', b: 'i51', color: '#2563EB' }, // LCD.D7 (strip a86) -> RD7 (strip g51)
      { id: 'LAB7-W7', a: 'o34', b: 'l53', color: '#059669' }, // tụ C0 (strip n34) -> OSC1 (strip n53/m53, lỗ l53 dưới thân chip)
      { id: 'LAB7-W8', a: 'o30', b: 'B-30', color: '#0F172A' }, // tụ C0 (strip n30) -> GND (rail -)
      { id: 'LAB7-W9', a: 'o40', b: 'l54', color: '#059669' }, // tụ C1 (strip n40) -> OSC2 (strip n54/m54, lỗ l54 dưới thân chip)
      { id: 'LAB7-W10', a: 'o36', b: 'B-36', color: '#0F172A' }, // tụ C1 (strip n36) -> GND (rail -)
      { id: 'LAB7-W11', a: 'b76', b: 'B+76', color: '#DC2626' }, // LCD.VDD (strip a76) -> rail + (+5V)
      { id: 'LAB7-W12', a: 'b75', b: 'B-75', color: '#0F172A' }, // LCD.VSS (strip a75) -> rail - (GND)
    ],
  },
  {
    id: 'dieu-khien-toc-do-dong-co',
    title: 'Điều khiển tốc độ động cơ',
    desc: 'Động cơ DC nối RC2/CCP1 (chân 17), đầu còn lại về GND. Nút TĂNG nối RB0 (chân 33), nút GIẢM nối RB1 (chân 34), đầu còn lại của mỗi nút về GND (nhấn = mức 0). LCD 16x2 chế độ 8-bit đấu sẵn: RS→RE0 (chân 8), E→RE1 (chân 9), D0→RD0 (chân 19), D1→RD1 (chân 20), D2→RD2 (chân 21), D3→RD3 (chân 22), D4→RD4 (chân 27), D5→RD5 (chân 28), D6→RD6 (chân 29), D7→RD7 (chân 30); VDD→+5V, VSS→GND. Thạch anh 4MHz nối OSC1 (chân 13) – OSC2 (chân 14), mỗi chân thạch anh có 1 tụ gốm 22pF về GND.',
    code: `#include <xc.h>
#define _XTAL_FREQ 4000000

void LCD_WAIT() {
  __delay_us(100);
}

void LCD_CMD(unsigned char c) {
  RE0 = 0;
  PORTD = c;
  RE1 = 1;
  RE1 = 0;
  LCD_WAIT();
}

void LCD_DATA(unsigned char c) {
  RE0 = 1;
  PORTD = c;
  RE1 = 1;
  RE1 = 0;
  LCD_WAIT();
}

void LCD_NUM(int n) {
  if (n >= 100) {
    LCD_DATA('0' + n / 100);
    LCD_DATA('0' + (n / 10) % 10);
    LCD_DATA('0' + n % 10);
  } else if (n >= 10) {
    LCD_DATA('0' + n / 10);
    LCD_DATA('0' + n % 10);
  } else {
    LCD_DATA('0' + n);
  }
}

void LCD_SHOW(int pct) {
  LCD_CMD(0x01);
  __delay_ms(2);
  LCD_DATA('T');
  LCD_DATA('O');
  LCD_DATA('C');
  LCD_DATA(' ');
  LCD_DATA('D');
  LCD_DATA('O');
  LCD_DATA(':');
  LCD_DATA(' ');
  LCD_NUM(pct);
  LCD_DATA('%');
}

void PWM_SET(int duty) {
  CCPR1L = duty >> 2;
  CCP1CON = 0x0C | ((duty & 3) << 4);
}

void main() {
  int step = 0;
  int duty = 0;
  int pct = 0;
  TRISB = 0xFF;
  TRISC = 0;
  TRISD = 0;
  TRISE = 0;
  PR2 = 255;
  T2CON = 0x04;
  CCP1CON = 0x0C;
  CCPR1L = 0;
  LCD_CMD(0x38);
  LCD_CMD(0x0C);
  LCD_CMD(0x01);
  LCD_CMD(0x06);
  LCD_SHOW(0);
  while (1) {
    if (RB0 == 0) {
      if (step < 10) step = step + 1;
      duty = step * 103;
      if (duty > 1023) duty = 1023;
      pct = step * 10;
      PWM_SET(duty);
      LCD_SHOW(pct);
      while (RB0 == 0) {
      }
      __delay_ms(20);
    }
    if (RB1 == 0) {
      if (step > 0) step = step - 1;
      duty = step * 103;
      if (duty > 1023) duty = 1023;
      pct = step * 10;
      PWM_SET(duty);
      LCD_SHOW(pct);
      while (RB1 == 0) {
      }
      __delay_ms(20);
    }
    __delay_ms(20);
  }
}`,
    size: { cols: 100, rows: 20, rails: true },
    components: [
      { id: 'BTN0', type: 'button', anchor: 's45', rot: 0, props: {} },
      { id: 'BTN1', type: 'button', anchor: 's52', rot: 0, props: {} },
      { id: 'LCD1', type: 'lcd', anchor: 'a77', rot: 0, props: {} },
      // Mạch dao động thạch anh (y hệt Lab 2/4/5/6/7).
      { id: 'X0', type: 'crystal', anchor: 'o53', rot: 0, props: { freq: 4000000 } },
      { id: 'C0', type: 'capacitor', anchor: 'n30', rot: 0, props: { value: 22 } },
      { id: 'C1', type: 'capacitor', anchor: 'n36', rot: 0, props: { value: 22 } },
      // Động cơ PHẢI đứng cuối danh sách: benchToNetlist nối các term
      // trong 1 group thành chuỗi, mà buildNets (wiring.js) chỉ nối dây
      // khi cả 2 đầu đều là terminal của linh kiện có trong netlist CPU
      // (motor/tụ bị loại khỏi netlist). Nếu M0.- đứng giữa chuỗi GND
      // thì dây 2 bên nó bị bỏ qua, nút T2 và LCD.VSS tách khỏi GND
      // (otherLevel=null, nút nhấn không kéo RB0/RB1 về 0). Đặt M0 cuối
      // thì chuỗi GND là PIC.VSS -> BTN0.T2 -> BTN1.T2 -> LCD1.VSS ->
      // M0.- (M0.- ở cuối, dây sau nó bị bỏ cũng không ảnh hưởng).
      { id: 'M0', type: 'motor', anchor: 's70', rot: 0, props: { value: 100 } },
    ],
    // Quy tắc dây lab: cắm vào lỗ kề trong cùng đoạn strip (5 hàng), KHÔNG cắm trùng lỗ chân linh kiện.
    // Động cơ M0 (s70/s71): + -> RC2/CCP1 (strip m57, lỗ l57), - -> GND.
    // Nút BTN0 (s45/s46): T1 -> RB0 (strip g48, lỗ i48), T2 -> GND.
    // Nút BTN1 (s52/s53): T1 -> RB1 (strip g47, lỗ i47), T2 -> GND.
    // LCD 8-bit + nguồn + dao động y hệt Lab 2 (đổi prefix LAB8-W).
    wires: [
      { id: 'LAB8-W1', a: 'b77', b: 'n48', color: '#2563EB' }, // LCD.RS (strip a77) -> RE0 (strip m48)
      { id: 'LAB8-W2', a: 'b78', b: 'n49', color: '#2563EB' }, // LCD.E (strip a78) -> RE1 (strip m49)
      { id: 'LAB8-W3', a: 'b79', b: 'n59', color: '#2563EB' }, // LCD.D0 (strip a79) -> RD0 (strip m59)
      { id: 'LAB8-W4', a: 'b80', b: 'n60', color: '#2563EB' }, // LCD.D1 (strip a80) -> RD1 (strip m60)
      { id: 'LAB8-W5', a: 'b81', b: 'i60', color: '#2563EB' }, // LCD.D2 (strip a81) -> RD2 (strip g60)
      { id: 'LAB8-W6', a: 'b82', b: 'i59', color: '#2563EB' }, // LCD.D3 (strip a82) -> RD3 (strip g59)
      { id: 'LAB8-W7', a: 'b83', b: 'i54', color: '#2563EB' }, // LCD.D4 (strip a83) -> RD4 (strip g54)
      { id: 'LAB8-W8', a: 'b84', b: 'i53', color: '#2563EB' }, // LCD.D5 (strip a84) -> RD5 (strip g53)
      { id: 'LAB8-W9', a: 'b85', b: 'i52', color: '#2563EB' }, // LCD.D6 (strip a85) -> RD6 (strip g52)
      { id: 'LAB8-W10', a: 'b86', b: 'i51', color: '#2563EB' }, // LCD.D7 (strip a86) -> RD7 (strip g51)
      { id: 'LAB8-W11', a: 'b76', b: 'B+76', color: '#DC2626' }, // LCD.VDD (strip a76) -> rail + (+5V)
      { id: 'LAB8-W12', a: 'b75', b: 'B-75', color: '#0F172A' }, // LCD.VSS (strip a75) -> rail - (GND)
      { id: 'LAB8-W13', a: 'o34', b: 'l53', color: '#059669' }, // tụ C0 (strip n34) -> OSC1 (strip n53/m53, lỗ l53 dưới thân chip)
      { id: 'LAB8-W14', a: 'o30', b: 'B-30', color: '#0F172A' }, // tụ C0 (strip n30) -> GND (rail -)
      { id: 'LAB8-W15', a: 'o40', b: 'l54', color: '#059669' }, // tụ C1 (strip n40) -> OSC2 (strip n54/m54, lỗ l54 dưới thân chip)
      { id: 'LAB8-W16', a: 'o36', b: 'B-36', color: '#0F172A' }, // tụ C1 (strip n36) -> GND (rail -)
      { id: 'LAB8-W17', a: 't70', b: 'l57', color: '#2563EB' }, // động cơ + (strip s70) -> RC2/CCP1 (strip m57)
      { id: 'LAB8-W18', a: 't71', b: 'B-71', color: '#0F172A' }, // động cơ - (strip s71) -> GND (rail -)
      { id: 'LAB8-W19', a: 't45', b: 'i48', color: '#F59E0B' }, // nút TĂNG T1 (strip s45) -> RB0 (strip g48)
      { id: 'LAB8-W20', a: 't46', b: 'B-46', color: '#0F172A' }, // nút TĂNG T2 (strip s46) -> GND (rail -)
      { id: 'LAB8-W21', a: 't52', b: 'i47', color: '#F59E0B' }, // nút GIẢM T1 (strip s52) -> RB1 (strip g47)
      { id: 'LAB8-W22', a: 't53', b: 'B-53', color: '#0F172A' }, // nút GIẢM T2 (strip s53) -> GND (rail -)
    ],
  },
];

export function getLab(id) {
  return LABS.find((l) => l.id === id) || null;
}

// Dựng state đầy đủ của 1 lab: bàn mặc định (chip + nguồn + dây nguồn)
// + linh kiện/dây riêng của lab. Trả {ok, state} hoặc {ok:false, reason}.
export function buildLabState(lab) {
  if (!lab || !Array.isArray(lab.components) || !Array.isArray(lab.wires)) {
    return { ok: false, reason: 'Bài lab không hợp lệ.' };
  }
  const state = defaultBenchState(lab.size);
  for (const comp of lab.components) {
    if (!comp || typeof comp.id !== 'string' || typeof comp.type !== 'string' || typeof comp.anchor !== 'string') {
      return { ok: false, reason: 'Linh kiện trong lab không hợp lệ.' };
    }
    const chk = canPlace(state, comp.type, comp.anchor, comp.rot || 0);
    if (!chk.ok) return { ok: false, reason: `Không đặt được ${comp.id} vào lỗ ${comp.anchor}: ${chk.reason}` };
    state.components.push({
      id: comp.id, type: comp.type, anchor: comp.anchor, rot: comp.rot || 0,
      props: { ...defaultProps(comp.type), ...(comp.props || {}) },
    });
  }
  const seen = new Set();
  for (const w of lab.wires) {
    if (!w || typeof w.id !== 'string' || typeof w.color !== 'string') {
      return { ok: false, reason: 'Dây trong lab không hợp lệ.' };
    }
    const okEnd = (e) => {
      if (typeof e !== 'string') return false;
      if (parseHole(e, state.size)) return true;
      return !!parsePsuPost(e);
    };
    if (!okEnd(w.a) || !okEnd(w.b)) {
      return { ok: false, reason: `Dây ${w.id} có đầu không hợp lệ trên board.` };
    }
    if (w.a === w.b) return { ok: false, reason: `Dây ${w.id} có 2 đầu trùng nhau.` };
    const key = [w.a, w.b].sort().join('|');
    if (seen.has(key)) return { ok: false, reason: `Dây ${w.id} trùng với 1 dây khác trong lab.` };
    seen.add(key);
    if (state.wires.some((x) => (x.a === w.a && x.b === w.b) || (x.a === w.b && x.b === w.a))) {
      return { ok: false, reason: `Dây ${w.id} trùng với dây nguồn mặc định.` };
    }
    state.wires.push({ id: w.id, a: w.a, b: w.b, color: w.color });
  }
  return { ok: true, state };
}
